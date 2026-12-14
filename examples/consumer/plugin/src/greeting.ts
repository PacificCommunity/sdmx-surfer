// The module the app supplies to the plugin, imported as
// "@example/hello-greeting": a name outside the @sdmx-surfer scope, so the
// app's tsconfig paths entry for it is one `surfer routes sync` owns only
// through its record.

export interface HelloGreeting {
  /** The words the page and the API route answer with. */
  text: string;
}
