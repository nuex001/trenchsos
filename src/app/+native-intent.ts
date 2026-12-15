// Deep links like <scheme>://token/<mint> (share, full-screen alarm "Open token")
// and <scheme>://join/<CODE> (squad invites) are handled by the home screen's
// Linking listener, so the router just stays on the home screen for them.
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  return /(^|\/)(token|join)\//.test(path) ? '/' : path
}
