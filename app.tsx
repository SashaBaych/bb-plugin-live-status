// Live Status frontend: one side tab in every chat.
import { definePluginApp } from "@get-bb/plugin-sdk/app";
import { LiveStatusTab } from "./src/LiveStatusTab.js";

export default definePluginApp((app) => {
  app.slots.experimental_tab({
    context: { kind: "thread" },
    availability: "fixed",
    id: "live-status",
    title: "Live status",
    icon: "Bot",
    layout: "padded",
    component: LiveStatusTab,
  });
});
