// M43c. The two parts of a selected file's path the app may use. The folder is never sent or logged:
// `baseName` goes to the model with the file's text, `extensionOf` to the log and to the refusal sentences.
// Both take Windows and forward slashes, since the path comes from Explorer.

export function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? "";
}

// The extension, lower case with its dot (".pdf"), or "" for a name with none. A leading dot alone
// (".gitignore") is a name, not an extension.
export function extensionOf(path: string): string {
  const name = baseName(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot).toLowerCase() : "";
}
