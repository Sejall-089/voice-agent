// A sound file imported from the renderer is a URL to the bundled asset (Vite). One today:
// the needs-you chime (M23).
declare module "*.wav" {
  const url: string;
  export default url;
}

// M39b: the service logos beside a "not set up" reply (assets/logos, SOURCES.md there).
declare module "*.svg" {
  const url: string;
  export default url;
}
