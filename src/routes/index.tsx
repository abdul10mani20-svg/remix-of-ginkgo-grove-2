import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { ArrowDownToLine, ArrowUpRight, Check, FileArchive, PackageCheck, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import logo from "@/assets/lovablexpro-icon.asset.json";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "LovableXPro — Protected & Developer Downloads" },
      { name: "description", content: "Download the protected or readable developer edition of LovableXPro for your Chromium browser." },
      { property: "og:title", content: "LovableXPro — Protected & Developer Downloads" },
      { property: "og:description", content: "Two editions with the same license protection, main-account return, mode controls, and precision stop." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  const [downloading, setDownloading] = useState<string | null>(null);
  const [downloaded, setDownloaded] = useState<string[]>([]);
  const [error, setError] = useState("");

  async function download(filename: string) {
    setDownloading(filename);
    setError("");
    try {
      const response = await fetch("/" + filename);
      if (!response.ok) throw new Error("The download could not be opened. Please try again.");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setDownloaded((previous) => previous.includes(filename) ? previous : [...previous, filename]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The download failed. Please try again.");
    } finally {
      setDownloading(null);
    }
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-6 py-5 md:px-10">
          <div className="flex items-center gap-3">
            <img src={logo.url} alt="" className="size-9 rounded-md" />
            <span className="font-semibold">LovableXPro</span>
          </div>
          <span className="text-xs text-muted-foreground">EXTENSION RELEASE</span>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-6 pb-16 pt-12 md:px-10 md:pt-20">
        <div className="mb-7 flex items-center gap-2 text-sm font-medium text-primary"><PackageCheck className="size-4" /> Merged edition · 6.38.43</div>
        <h1 className="text-4xl font-semibold leading-tight md:text-5xl">LovableXPro</h1>
        <p className="mt-4 max-w-xl text-base leading-relaxed text-muted-foreground">Your stable extension. Only the additions we agreed on.</p>

        <section aria-label="Extension downloads" className="mt-10 grid gap-8 border-y border-border py-7 md:grid-cols-2">
          {[
            { name: "Protected Build", filename: "LovableXPro-protected.zip", detail: "Production edition · Obfuscated source", icon: ShieldCheck },
            { name: "Developer Build", filename: "LovableXPro-merged.zip", detail: "Readable source · Same functionality", icon: FileArchive },
          ].map((build) => <div key={build.filename} className="flex min-w-0 flex-col items-start gap-4">
            <div className="flex items-center gap-3 text-primary"><build.icon className="size-6 shrink-0" /><h2 className="text-lg font-semibold text-foreground">{build.name}</h2></div>
            <div className="min-w-0"><p className="text-sm text-muted-foreground">{build.detail}</p><p className="mt-1 break-all text-xs text-muted-foreground">{build.filename}</p></div>
            <Button size="lg" onClick={() => download(build.filename)} disabled={downloading !== null} aria-label={`Download ${build.name}`}>
              {downloaded.includes(build.filename) ? <Check /> : <ArrowDownToLine />}
              {downloading === build.filename ? "Downloading…" : downloaded.includes(build.filename) ? "Download again" : "Download " + build.name}
            </Button>
          </div>)}
        </section>
        <div role="status" className="min-h-8 pt-2 text-sm text-muted-foreground">{downloaded.length > 0 && !error ? "Your ZIP is ready to unzip." : ""}</div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

        <div className="mt-7 grid gap-12 md:grid-cols-[1.2fr_1fr]">
          <section aria-labelledby="installation-heading">
            <h2 id="installation-heading" className="text-xl font-semibold">Install in your browser</h2>
            <ol className="mt-6 space-y-5">
              {[
                <>Unzip the downloaded file into a permanent folder.</>,
                <>Open <code className="text-foreground">chrome://extensions</code> in Chrome.</>,
                <>Turn on <strong className="font-medium text-foreground">Developer mode</strong> in the top-right corner.</>,
                <>Disable the old extension, click <strong className="font-medium text-foreground">Load unpacked</strong>, and select the unzipped folder. Keep only one edition enabled.</>,
                <>Refresh your open Lovable project tabs.</>,
              ].map((step, index) => <li key={index} className="flex items-start gap-4 text-sm leading-relaxed text-muted-foreground"><span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-border text-xs text-foreground">{index + 1}</span><span>{step}</span></li>)}
            </ol>
            <p className="mt-6 text-xs text-muted-foreground">Chrome · Edge · Brave · Arc · Opera</p>
          </section>
          <section aria-labelledby="release-heading" className="border-t border-border pt-7 md:border-l md:border-t-0 md:pl-10 md:pt-0">
            <h2 id="release-heading" className="text-xl font-semibold">This release</h2>
            <ul className="mt-6 space-y-4 text-sm text-muted-foreground">
              {["Happy Little license checks on sends & mode actions", "Back to your main account", "Unreadable-prompt toast removed", "Chat / Build, Master Prompt & precision stop"].map(item => <li key={item} className="flex items-start gap-3"><Check className="mt-0.5 size-4 shrink-0 text-primary" />{item}</li>)}
            </ul>
            <div className="mt-7 flex items-start gap-3 border-t border-border pt-5 text-sm leading-relaxed text-muted-foreground"><ShieldCheck className="mt-0.5 size-5 shrink-0 text-primary" /><p>Original services preserved. No background pool-service or relay-client overhaul.</p></div>
            <p className="mt-4 text-xs leading-relaxed text-muted-foreground">Protection discourages copying; it cannot hide client-side keys completely. Both editions are public downloads.</p>
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">Main-account return needs a backup captured before switching with this version. Signed-in switching and account return still need confirmation in your browser.</p>
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">After switching, original Visual Edit request details are preserved. Automatic Visual Edit activation for ordinary prompts is not included; live Eklas execution remains unverified.</p>
          </section>
        </div>
        <footer className="mt-14 flex items-center justify-between gap-4 border-t border-border pt-5 text-xs text-muted-foreground">
          <span>Stable base 6.38.31 + selected 6.43.1 additions</span>
          <Button asChild variant="link" size="sm" className="shrink-0 px-0 text-xs"><a href="https://lovable.dev" target="_blank" rel="noopener noreferrer">Lovable <ArrowUpRight /></a></Button>
        </footer>
      </main>
    </div>
  );
}
