// The dashboard shell (design Decisions 12 and 16): the hash router, the view registry, the
// panel state contract, the fetch store, the freshness poll and the chrome around the views
// (header, tab bar, search, freshness chip and sheet, banners). Views register themselves with
// registerView and never edit this file. Everything from the API enters the page as text.
//
// window.noggingApp:
//   registerView(name, module)  name is start, beads, graph or detail.
//     start/beads/graph: module.mount(container, ctx), optional update(ctx) and unmount().
//     detail: module.open(id, ctx) and module.close(); the detail is an overlay on any route.
//   openDetail(id), closeDetail()  set or drop `bead=<ID>` in the hash.
//   panel({title, meta})  -> {element, body, set(state, info), setMeta(text), load(name, path, build)}
//     states: loading, ready (info = a node or a list of nodes), gap (info = {since}),
//     empty (info = text), error (info = {message, retry}).
//   store  get(name, path, {force}) -> Promise<{ok, status, envelope}>, peek(name), subscribe(fn).
//   link(route, params), navigate(route, params).
(function () {
  "use strict";
  var D = window.noggingDom;
  var F = window.noggingFormat;
  var T = window.noggingTheme;
  var el = D.el;

  var POLL_MS = 10000;
  var STALE_MS = 5 * 60 * 1000;
  var TITLE = "Nogging dashboard";
  var TABS = [
    { route: "start", path: "/", label: "Overview" },
    { route: "beads", path: "/beads", label: "Beads" },
    { route: "graph", path: "/graph", label: "Graph" },
  ];
  var STATES = ["loading", "ready", "gap", "empty", "error"];
  var VIEW_NAMES = ["start", "beads", "graph", "detail"];
  var BEAD_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

  var views = {};
  var parts = {};
  var current = { route: null, key: null, unmount: null, bead: null };
  var fullpage = null;
  var started = false;

  /* ---------------------------------------------------------------- the router */

  function parseHash() {
    var raw = window.location.hash.replace(/^#/, "");
    var cut = raw.indexOf("?");
    var path = cut < 0 ? raw : raw.slice(0, cut);
    var params = new URLSearchParams(cut < 0 ? "" : raw.slice(cut + 1));
    var route = path === "/beads" ? "beads" : path === "/graph" ? "graph" : "start";
    var bead = params.get("bead");
    return { route: route, params: params, bead: bead && BEAD_ID.test(bead) ? bead : null };
  }

  function pathOf(route) {
    return TABS.filter(function (tab) { return tab.route === route; })[0].path;
  }

  function link(route, params) {
    var query = new URLSearchParams();
    Object.keys(params || {}).forEach(function (name) {
      if (params[name] !== null && params[name] !== undefined && params[name] !== "") {
        query.set(name, String(params[name]));
      }
    });
    var text = query.toString();
    return "#" + pathOf(route) + (text ? "?" + text : "");
  }

  function navigate(route, params) {
    window.location.hash = link(route, params);
  }

  function withBead(id) {
    var here = parseHash();
    var next = {};
    here.params.forEach(function (value, name) { next[name] = value; });
    delete next.bead;
    if (id) {
      next.bead = id;
    }
    navigate(here.route, next);
  }

  function openDetail(id) {
    if (!BEAD_ID.test(String(id))) {
      return;
    }
    withBead(String(id));
  }

  function closeDetail() {
    withBead(null);
  }

  // The underlying view is keyed without `bead`, so opening a detail does not rebuild the page.
  function viewKey(here) {
    var rest = [];
    here.params.forEach(function (value, name) {
      if (name !== "bead") {
        rest.push(name + "=" + value);
      }
    });
    return here.route + "?" + rest.sort().join("&");
  }

  function context(here) {
    return {
      route: here.route, params: here.params, store: store, panel: panel, navigate: navigate, link: link,
      openDetail: openDetail, closeDetail: closeDetail, format: F, dom: D,
    };
  }

  function registerView(name, module) {
    if (VIEW_NAMES.indexOf(name) < 0) {
      throw new Error("registerView: unknown view " + name);
    }
    var entry = name === "detail" ? ["open", "close"] : ["mount"];
    entry.forEach(function (method) {
      if (!module || typeof module[method] !== "function") {
        throw new Error("registerView: " + name + " needs a " + method + " function");
      }
    });
    views[name] = module;
    if (started) {
      if (name === "detail") {
        current.bead = null;
      } else if (name === current.route) {
        current.key = null;
      }
      render();
    }
  }
}());
