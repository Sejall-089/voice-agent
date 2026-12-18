// M45a recon X1's native messaging host (docs/M45-plan.md, "The extension"). The browser starts it (through the .bat
// the recon's --install writes) when the prototype extension connects. It relays frames between the browser (stdin
// and stdout, each message a 4-byte little-endian length then JSON) and the recon's named pipe (one JSON per line).
// It reads and keeps nothing else, and opens no network connection.
//
//   node host.mjs [chrome-extension://<id>/]          the relay (the browser passes the caller's origin)
//   node host.mjs --probe <browser> [origin]          answers once, so the extension learns this name was started
import { connect } from "node:net";

const PIPE = "\\\\.\\pipe\\voice-agent-x1-recon";
const args = process.argv.slice(2);

function writeFrame(value) {
  const body = Buffer.from(JSON.stringify(value), "utf8");
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  process.stdout.write(Buffer.concat([head, body]));
}

if (args[0] === "--probe") {
  writeFrame({ probe: args[1] ?? "?" });
  setTimeout(() => process.exit(0), 1000);
} else {
  const started = Date.now();
  let pipe = null;
  const queue = [];
  const tryConnect = (left) => {
    const socket = connect(PIPE);
    socket.once("connect", () => {
      pipe = socket;
      socket.write(`${JSON.stringify({ event: "host", origin: args[0] ?? "", startedMs: Date.now() - started })}\n`);
      for (const line of queue.splice(0)) socket.write(line);
      let buffered = "";
      socket.on("data", (chunk) => {
        buffered += chunk.toString("utf8");
        let at;
        while ((at = buffered.indexOf("\n")) !== -1) {
          const line = buffered.slice(0, at);
          buffered = buffered.slice(at + 1);
          if (line.trim().length > 0) writeFrame(JSON.parse(line));
        }
      });
      socket.on("close", () => process.exit(0));
    });
    socket.once("error", () => {
      if (left <= 0) process.exit(0);
      setTimeout(() => tryConnect(left - 1), 500);
    });
  };
  tryConnect(20);

  let input = Buffer.alloc(0);
  process.stdin.on("data", (chunk) => {
    input = Buffer.concat([input, chunk]);
    while (input.length >= 4) {
      const size = input.readUInt32LE(0);
      if (input.length < 4 + size) break;
      const body = input.subarray(4, 4 + size).toString("utf8");
      input = input.subarray(4 + size);
      const line = `${JSON.stringify({ ...JSON.parse(body), bytes: size })}\n`;
      if (pipe === null) queue.push(line);
      else pipe.write(line);
    }
  });
  process.stdin.on("end", () => process.exit(0));
}
