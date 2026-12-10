import type {Metadata} from "next";
import {PlayGuide} from "@/components/play-guide";

export const metadata: Metadata = {
  title: "How to play · The Christmas Gift Case",
  description: "Watch Euno’s gift exchange from the first roll to pickup. Practise using Steal and Firewall, requesting a final swap and collecting your gift."
};

export default function HowToPlay() {
  return (
    <main className="app-shell view-rules">
      <div className="shell">
        <PlayGuide returnLabel="Back to briefing" />
      </div>
    </main>
  );
}
