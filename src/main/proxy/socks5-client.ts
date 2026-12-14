import net from 'node:net';

export interface Socks5ConnectOptions {
  proxyHost: string;
  proxyPort: number;
  targetHost: string;
  targetPort: number;
  username?: string;
  password?: string;
  timeoutMs?: number;
}

class SocketByteReader {
  private buffer = Buffer.alloc(0);
  private waiters: Array<() => void> = [];
  private ended = false;
  private error: Error | null = null;

  constructor(private readonly socket: net.Socket) {
    socket.on('data', this.onData);
    socket.on('error', this.onError);
    socket.on('close', this.onClose);
  }

  private onData = (chunk: Buffer) => {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    this.flushWaiters();
  };

  private onError = (err: Error) => {
    this.error = err;
    this.ended = true;
    this.flushWaiters();
  };

  private onClose = () => {
    this.ended = true;
    this.flushWaiters();
  };

  private flushWaiters() {
    const list = this.waiters.splice(0);
    for (const w of list) w();
  }

  async readExact(n: number): Promise<Buffer> {
    while (this.buffer.length < n) {
      if (this.error) throw this.error;
      if (this.ended) throw new Error('SOCKS5 connection closed unexpectedly during handshake');
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
    const out = this.buffer.subarray(0, n);
    this.buffer = this.buffer.subarray(n);
    return out;
  }

  detach(): void {
    this.socket.off('data', this.onData);
    this.socket.off('error', this.onError);
    this.socket.off('close', this.onClose);
    if (this.buffer.length > 0) {
      this.socket.unshift(this.buffer);
      this.buffer = Buffer.alloc(0);
    }
  }
}

function encodeSocks5Address(host: string): Buffer {
  const ipType = net.isIP(host);
  if (ipType === 4) {
    const parts = host.split('.').map((n) => Number(n) & 0xff);
    return Buffer.from([0x01, ...parts]);
  }
  if (ipType === 6) {
    // Fallback to domain encoding if IPv6 literal parsing isn't trivial, or parse 16 bytes
    const hostBuf = Buffer.from(host, 'utf8');
    return Buffer.concat([Buffer.from([0x03, hostBuf.length]), hostBuf]);
  }
  // ATYP = 0x03 (Domain Name) -> remote proxy resolves DNS (zero local DNS leak)
  const hostBuf = Buffer.from(host, 'utf8');
  if (hostBuf.length > 255) {
    throw new Error(`Target host too long for SOCKS5: ${host}`);
  }
  return Buffer.concat([Buffer.from([0x03, hostBuf.length]), hostBuf]);
}

export async function connectSocks5(opts: Socks5ConnectOptions): Promise<net.Socket> {
  const timeoutMs = opts.timeoutMs ?? 15000;
  const socket = net.createConnection({ host: opts.proxyHost, port: opts.proxyPort });
  socket.setNoDelay(true);

  const timer = setTimeout(() => {
    socket.destroy(new Error(`SOCKS5 connect timeout after ${timeoutMs}ms`));
  }, timeoutMs);

  const reader = new SocketByteReader(socket);

  try {
    await new Promise<void>((resolve, reject) => {
      const onConnect = () => {
        socket.off('error', onErr);
        resolve();
      };
      const onErr = (err: Error) => {
        socket.off('connect', onConnect);
        reject(err);
      };
      socket.once('connect', onConnect);
      socket.once('error', onErr);
    });

    const hasAuth = Boolean(opts.username || opts.password);
    const methods = hasAuth ? [0x00, 0x02] : [0x00];
    socket.write(Buffer.from([0x05, methods.length, ...methods]));

    const greetingReply = await reader.readExact(2);
    if (greetingReply[0] !== 0x05) {
      throw new Error(`Invalid SOCKS5 version: ${greetingReply[0]}`);
    }
    const chosenMethod = greetingReply[1];
    if (chosenMethod === 0xff) {
      throw new Error('SOCKS5 server rejected all authentication methods');
    }

    if (chosenMethod === 0x02) {
      const userBuf = Buffer.from(opts.username || '', 'utf8');
      const passBuf = Buffer.from(opts.password || '', 'utf8');
      const authPacket = Buffer.concat([
        Buffer.from([0x01, userBuf.length]),
        userBuf,
        Buffer.from([passBuf.length]),
        passBuf,
      ]);
      socket.write(authPacket);
      const authReply = await reader.readExact(2);
      if (authReply[1] !== 0x00) {
        throw new Error('SOCKS5 username/password authentication failed');
      }
    } else if (chosenMethod !== 0x00) {
      throw new Error(`Unsupported SOCKS5 auth method: ${chosenMethod}`);
    }

    // Send CONNECT request (CMD = 0x01)
    const addrBuf = encodeSocks5Address(opts.targetHost);
    const portBuf = Buffer.alloc(2);
    portBuf.writeUInt16BE(opts.targetPort, 0);
    socket.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00]), addrBuf, portBuf]));

    const head = await reader.readExact(4);
    if (head[0] !== 0x05) {
      throw new Error(`Invalid SOCKS5 reply version: ${head[0]}`);
    }
    if (head[1] !== 0x00) {
      throw new Error(`SOCKS5 CONNECT rejected with status code 0x${head[1].toString(16)}`);
    }

    const atyp = head[3];
    if (atyp === 0x01) {
      await reader.readExact(4 + 2);
    } else if (atyp === 0x03) {
      const lenBuf = await reader.readExact(1);
      await reader.readExact(lenBuf[0] + 2);
    } else if (atyp === 0x04) {
      await reader.readExact(16 + 2);
    } else {
      throw new Error(`Unknown SOCKS5 ATYP: ${atyp}`);
    }

    reader.detach();
    clearTimeout(timer);
    return socket;
  } catch (err) {
    clearTimeout(timer);
    reader.detach();
    socket.destroy();
    throw err;
  }
}
