/* Update check: decides what to do about releases. No DOM, no network:
 * app.js passes the versions in, tests run it under node.
 *
 *   running      BUILD_ID of the code on this page
 *   latest       version.json on the server
 *   seen         last version this device was told about (null = first visit)
 *   reloadedFor  release this tab already reloaded for
 *
 * Returns one of:
 *   'reload'    this page is older than the server and hasn't tried reloading yet
 *   'banner'    this page is current and this device hasn't heard about it
 *   'remember'  first visit: nothing to announce, just note the version
 *   'none'
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.UpdateCheck = api;
})(typeof self !== 'undefined' ? self : this, function () {
  /** Negative when a is older than b, 0 when equal, positive when newer. */
  function compare(a, b) {
    const pa = String(a).split('.'), pb = String(b).split('.');
    for (let i = 0; i < 3; i++) {
      const d = (parseInt(pa[i], 10) || 0) - (parseInt(pb[i], 10) || 0);
      if (d) return d;
    }
    return 0;
  }

  function decide({ running, latest, seen, reloadedFor }) {
    if (!running || !latest) return 'none';
    const gap = compare(running, latest);
    if (gap < 0) return reloadedFor === latest ? 'none' : 'reload';
    if (gap > 0) return 'none'; // the server copy of version.json is lagging
    if (!seen) return 'remember';
    return compare(seen, running) < 0 ? 'banner' : 'none';
  }

  return { compare, decide };
});
