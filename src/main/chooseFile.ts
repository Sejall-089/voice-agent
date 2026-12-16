// M43c part 2. "Choose a file…", the button on readFile's reply when no file was selected, handled here rather
// than in main.ts so a test can reach it (CLAUDE.md: anything in main.ts has no test that could fail).
//
// The rules:
//   - only the bar's own page can press it (the sender check), and only while that reply is on screen: the
//     words come from the shell (WindowsShell.takeFileChoice), never from the press, which carries nothing;
//   - the open-file dialog opens on that press and at no other time (spec.md §2, M43c);
//   - a cancel does nothing but say so in the log;
//   - the file picked is read as a new job, answered against the words that offered the button, through the
//     planner's readChosenFile (readFile, the same checks from the disk: a cloud-only file is still refused);
//   - the log never names the file: "a file was chosen" at most.

export interface ChooseFileShell {
  takeFileChoice(): string | null;
}

export async function onChooseFile(options: {
  fromBar: boolean;
  shell: ChooseFileShell;
  // The open-file dialog: the path picked, or null for a cancel.
  pick: () => Promise<string | null>;
  // A new job for the words and the file (the job runner, with `chosenFile`).
  run: (words: string, path: string) => void;
  log?: (line: string) => void;
}): Promise<void> {
  if (!options.fromBar) return;
  const log = options.log ?? console.log;
  const words = options.shell.takeFileChoice();
  if (words === null) {
    log("[main] choose file ignored: no offer on screen");
    return;
  }
  log("[main] choose file: the dialog opened");
  let path: string | null;
  try {
    path = await options.pick();
  } catch {
    log("[main] choose file: the dialog failed");
    return;
  }
  if (path === null || path === "") {
    log("[main] choose file: cancelled");
    return;
  }
  log("[main] choose file: a file was chosen");
  options.run(words, path);
}
