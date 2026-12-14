import { describe, expect, it } from "vitest";
import { isPluginEnabled, NAVIGATION } from "@sdmx-surfer/core/internal/deployment";
import { createDeployment } from "@sdmx-surfer/core/deployment/define";
import { checkedPlugins } from "@sdmx-surfer/core/internal/plugins";
import { PLUGIN_API_VERSION, type NavContribution, type SurferPlugin } from "@sdmx-surfer/core/plugin";
import { composeNavigation, coreNavigation } from "@sdmx-surfer/core/internal/navigation";
import { profile } from "@sdmx-surfer/core/profile";

const CORE_NAV = coreNavigation("Data Surfer");

const plugin = (id: string, nav: NavContribution[] = [], apiVersion = PLUGIN_API_VERSION): SurferPlugin => ({
  id,
  name: id,
  apiVersion,
  nav,
});

const ids = (items: readonly NavContribution[]) => items.map((item) => item.id);

describe("plugin checks", () => {
  it("refuse a plugin written for another plugin API", () => {
    expect(() => checkedPlugins([plugin("maps", [], PLUGIN_API_VERSION + 1)])).toThrow(
      "Plugin maps in profile.plugins was written for plugin API " + (PLUGIN_API_VERSION + 1) + "; this core provides " + PLUGIN_API_VERSION,
    );
  });

  it("refuse ids that cannot be a URL segment, and ids used twice", () => {
    expect(() => checkedPlugins([plugin("Country Snapshots")])).toThrow(/lowercase letters/);
    expect(() => checkedPlugins([plugin("maps"), plugin("maps")])).toThrow("Two plugins share the id maps");
  });
});

describe("navigation", () => {
  const maps = plugin("maps", [
    { id: "maps", placement: "header", label: "Maps", href: "/maps" },
    { id: "maps", placement: "footer", label: "Pacific Maps", href: "/maps" },
  ]);
  const trade = plugin("trade", [{ id: "trade", placement: "header", label: "Trade", href: "/trade" }]);

  it("lists core's items, then each plugin's in profile order", () => {
    const navigation = composeNavigation(CORE_NAV, [trade, maps]);
    expect(ids(navigation.header)).toEqual(["home", "explore", "gallery", "about", "trade", "maps"]);
    expect(ids(navigation.footer)).toEqual(["surfer", "maps"]);
    expect(navigation.explore).toEqual([]);
  });

  it("lets the profile reorder and hide items per placement", () => {
    const navigation = composeNavigation(CORE_NAV, [trade, maps], {
      header: { order: ["maps", "home"], hidden: ["gallery", "trade"] },
    });
    expect(ids(navigation.header)).toEqual(["maps", "home", "explore", "about"]);
    expect(ids(navigation.footer)).toEqual(["surfer", "maps"]);
  });

  it("fails on an arrangement naming an item that does not exist, or on clashing ids", () => {
    expect(() => composeNavigation(CORE_NAV, [maps], { header: { hidden: ["galery"] } })).toThrow(
      "profile.navigation.header names galery, which is not a header item",
    );
    const clash = plugin("explorer", [{ id: "explore", placement: "header", label: "Explore", href: "/x" }]);
    expect(() => composeNavigation(CORE_NAV, [clash])).toThrow("Two header navigation items share the id explore");
  });

  it("gives the PDH deployment Country Snapshots in the footer and on Explore, not in the header", () => {
    expect(isPluginEnabled("countrysnapshots")).toBe(true);
    expect(ids(NAVIGATION.header)).toEqual(["home", "explore", "gallery", "about"]);
    expect(ids(NAVIGATION.footer)).toEqual(["surfer", "countrysnapshots"]);
    expect(NAVIGATION.explore.map((item) => item.href)).toEqual(["/countrysnapshots"]);
  });
});

describe("createDeployment", () => {
  // withSurfer() runs this at config time, so each of these fails the build.
  it("rejects a navigation arrangement naming an item that does not exist", () => {
    expect(() =>
      createDeployment({ ...profile, navigation: { footer: { order: ["countrysnapshot"] } } }),
    ).toThrow("profile.navigation.footer names countrysnapshot");
  });

  it("rejects a map preset whose layer host the CSP would block", () => {
    const [preset] = profile.data.mapPresets;
    expect(() =>
      createDeployment({ ...profile, data: { ...profile.data, mapLayerHosts: [] } }),
    ).toThrow("Map preset " + preset.id + " loads its layer from");
  });
});
