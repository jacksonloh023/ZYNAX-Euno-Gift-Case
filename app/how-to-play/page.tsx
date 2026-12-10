import type {Metadata} from "next";
import {PlayGuide} from "@/components/play-guide";

export const metadata: Metadata = {
  title: "How to play · The Christmas Gift Case",
  description: "Learn how the board works and play a practice round with Euno."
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
