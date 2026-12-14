import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DEPLOYMENT, isPluginEnabled } from "@sdmx-surfer/core/deployment";
import { AppHeader } from "@sdmx-surfer/ui/components/app-header";
import { AppFooter } from "@sdmx-surfer/ui/components/app-footer";
import { greeting } from "@example/hello-greeting";
import { HELLO_PLUGIN_ID } from "../plugin";

export const metadata: Metadata = { title: "Hello" };

/** The plugin's page, in the deployment's chrome; 404 when the profile does not list the plugin. */
export default function HelloPage() {
  if (!isPluginEnabled(HELLO_PLUGIN_ID)) notFound();
  return (
    <div className="flex min-h-screen flex-col">
      <AppHeader deployment={DEPLOYMENT} />
      <main className="flex-1 px-6 py-12">
        <h1 className="text-3xl font-bold">{greeting.text}</h1>
        <p className="mt-4">From the Hello plugin, in {DEPLOYMENT.profile.product.name}.</p>
      </main>
      <AppFooter deployment={DEPLOYMENT} />
    </div>
  );
}
