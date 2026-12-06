// The UIA host's replies, matched to the requests that asked for them (taskbar pointing, live
// finding 0.1).
//
// The host answers strictly in order, one line per request, with no id. So the Nth line belongs
// to the Nth request still waiting, and that holds only while EVERY request keeps its place until
// its line arrives.
//
// THE BUG THIS FIXES (M16 to taskbar pointing). A request that timed out used to be REMOVED from
// the queue. The host still answered it, later, and that late line was handed to whichever
// request was waiting next. Sejal's 0.1, on a machine so loaded that Piper took 9.3 s for one
// line: one reply came back after its limit, the window read received another command's answer
// and refused, and the taskbar read received the probe's answer ("[pointing] taskbar not read").
// Before taskbar pointing nothing was sent right after a timed-out request, so the late line found
// an empty queue and was dropped: the accident that hid it. The taskbar read is sent at once.
//
// Now a timed-out request stays in the queue, ABANDONED: its caller has been told it took too
// long, and its late line is taken and thrown away when it comes, so the next request gets its
// own. Pure (no process, no clock of its own), so tests/replyQueue.test.ts drives it directly.

interface Waiting {
  take: (line: string) => void;
  fail: (error: Error) => void;
}

export class ReplyQueue {
  private readonly waiting: Waiting[] = [];

  // Wait for the next line that belongs to this request. On timeout the promise rejects with
  // `timedOut()`, and the request keeps its place so its late line cannot go to anyone else.
  next(timeoutMs: number, timedOut: () => Error): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const entry: Waiting = {
        take: (line) => {
          clearTimeout(timer);
          resolve(line);
        },
        fail: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      };
      const timer = setTimeout(() => {
        // Abandoned, not removed: the host will still answer this request.
        entry.take = () => {};
        entry.fail = () => {};
        reject(timedOut());
      }, timeoutMs);
      this.waiting.push(entry);
    });
  }

  // A line from the host: it belongs to the oldest request still in the queue.
  deliver(line: string): void {
    this.waiting.shift()?.take(line);
  }

  // The host has gone: nothing still waiting will be answered.
  failAll(error: Error): void {
    while (this.waiting.length > 0) this.waiting.shift()?.fail(error);
  }

  // How many lines the host still owes, abandoned requests included.
  get owed(): number {
    return this.waiting.length;
  }
}
