// M45e: how the app and its bridge program talk (bridge/Bridge.cs, "The app's end"). One frame: a 4-byte length, a 4-byte
// connection number, a 1-byte kind, then the body; the length counts all that follows it. Numbers are lowest byte first.
export const FRAME = { opened: 1, closed: 2, message: 3, ready: 4, busy: 5 } as const;

export interface Frame {
  connection: number;
  kind: number;
  body: Buffer;
}

// The bridge passes at most 64 MB from a browser. A longer length is not one it wrote.
const MOST = 64 * 1024 * 1024 + 5;

export function frameOf(connection: number, kind: number, body: string): Buffer {
  const bytes = Buffer.from(body, "utf8");
  const head = Buffer.alloc(9);
  head.writeUInt32LE(5 + bytes.length, 0);
  head.writeInt32LE(connection, 4);
  head.writeUInt8(kind, 8);
  return Buffer.concat([head, bytes]);
}

// Puts frames back together from whatever pieces the pipe gives them in. Throws when what comes can't be frames.
export class FrameReader {
  private pieces: Buffer[] = [];
  private held = 0;
  private wanted = 4;

  push(piece: Buffer): Frame[] {
    this.pieces.push(piece);
    this.held += piece.length;
    const frames: Frame[] = [];
    // A page's tree comes in hundreds of pieces: they are joined once there are enough, not at each one.
    while (this.held >= this.wanted) {
      const all = this.pieces.length === 1 ? this.pieces[0]! : Buffer.concat(this.pieces);
      this.pieces = [all];
      const length = all.readUInt32LE(0);
      if (length < 5 || length > MOST) throw new Error("not a frame");
      this.wanted = 4 + length;
      if (this.held < this.wanted) break;
      frames.push({ connection: all.readInt32LE(4), kind: all.readUInt8(8), body: all.subarray(9, this.wanted) });
      const rest = all.subarray(this.wanted);
      this.pieces = rest.length === 0 ? [] : [rest];
      this.held = rest.length;
      this.wanted = 4;
    }
    return frames;
  }
}
