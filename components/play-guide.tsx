"use client";

import {RoundRehearsal} from "./round-rehearsal";
import "./play-guide.css";

type GuideProps = {
  returnLabel?: string;
  onReturn?: () => void;
  maxRounds?: number;
  finalSeconds?: number;
};

const screens = [
  {kind: "phone", title: "My board", detail: "Sign in on your phone with your player code. My case holds your roll button, gift and secret cards. Open Gift holders to look up a number."},
  {kind: "screen", title: "Live board", detail: "Follow rolls and gift reveals here or on the projector. When a new round starts, both screens show the previous round’s Steals and Firewall blocks. On your phone, you can also play a ready Steal from this board."},
  {kind: "desk", title: "Host desk", detail: "The host calls each turn, can pause the clock, and confirms Pass or Fail after an answer. Wait for that verdict before moving on."},
] as const;

const spaces = [
  {kind: "vault", icon: "gift", name: "Evidence vault", action: "Read your gift number.", detail: "Landing here reveals your assigned gift. Your name and number appear together on the live board."},
  {kind: "clue", icon: "clue", name: "Clue challenge", action: "Answer aloud.", detail: "Give the host your answer before time runs out. A confirmed Pass reveals your gift. A Fail leaves it sealed until a later turn or recovery."},
  {kind: "lead", icon: "lead", name: "Mystery lead", action: "Check your secret cards.", detail: "Draw a Steal or Firewall if you have a free slot. You can hold two cards. A new card becomes ready next round, or in the final exchange if the board ends first."},
] as const;

export function PlayGuide({returnLabel = "Back to briefing", onReturn, maxRounds, finalSeconds}: GuideProps) {
  const roundLimit = maxRounds === undefined ? "The default round limit is 5." : `The round limit for this game is ${maxRounds}.`;
  const windowLength = finalSeconds === undefined ? "120 seconds by default" : `${finalSeconds} seconds in this game`;
  return (
    <article className="play-guide" aria-labelledby="play-guide-title">
      <header className="guide-masthead">
        <div className="guide-mast-copy">
          <p className="guide-case-title">The Christmas Gift Case</p>
          <h1 id="play-guide-title">How to play</h1>
          <p className="guide-intro">Follow the clues, find your gift and decide whether to swap. See how a turn plays out, what your cards do and which gift to collect.</p>
          <nav aria-label="How to play shortcuts" className="guide-actions">
            <a href="#practice-round" className="guide-practice-link">Watch the walkthrough <span aria-hidden="true">↓</span></a>
            <a href="#game-flow" className="guide-flow-link">See the game flow</a>
          </nav>
        </div>
        <div className="guide-cover-art">
          <img src="/assets/euno-case-cover.webp" alt="Euno examines a wrapped gift with a magnifying glass." width="1240" height="930"/>
        </div>
      </header>

      <section className="guide-screens" aria-labelledby="guide-screen-title">
        <h2 id="guide-screen-title">Which screen do I use?</h2>
        <dl>
          {screens.map(screen => <div key={screen.kind} className="guide-screen">
            <dt><span aria-hidden="true" className={`guide-device guide-device-${screen.kind}`}/>{screen.title}</dt>
            <dd>{screen.detail}</dd>
          </div>)}
        </dl>
      </section>

      <RoundRehearsal/>

      <section id="game-flow" className="guide-flow" aria-labelledby="guide-flow-title" tabIndex={-1}>
        <h2 id="guide-flow-title">What happens in a game?</h2>
        <ol className="guide-timeline">
          <li><h3>Join the case</h3><p>Select <strong>Join as player</strong> and enter the private code from your host. Your phone opens My board. The host starts everyone in playing order.</p></li>
          <li><h3>Take your turn</h3><p>Look for <strong>You’re up next</strong> on My board. If you still need a gift, tap <strong>Roll the dice</strong>. Everyone moves the same marker from the previous landing space. Once you have a gift, you can play a ready Steal even during another player’s turn.</p></li>
          <li><h3>Reveal the remaining gifts</h3><p>One round gives everyone a turn. {roundLimit} The host can start recovery earlier. Recovery opens every gift still sealed.</p></li>
          <li><h3>Request a final swap</h3><p>During the final window ({windowLength}), use a ready Steal to submit one target. When submissions close, the game processes requests automatically in the order received. Each exchange uses the gifts those two players hold at that moment.</p><a className="guide-lesson-link" href="#final-swap">Watch the final swap</a></li>
          <li><h3>Pick up your gift</h3><p>Wait for the host to confirm final ownership. Open <strong>My board</strong> and show your final gift number to the helper. The host marks it collected.</p><a className="guide-lesson-link" href="#gift-pickup">Watch gift pickup</a></li>
        </ol>
      </section>

      <section className="guide-spaces" aria-labelledby="guide-space-title">
        <h2 id="guide-space-title">Read your landing space</h2>
        <div className="guide-space-row">
          {spaces.map(space => <div key={space.kind} className={`guide-tile guide-tile-${space.kind}`}>
            <img src={`/assets/${space.icon}.svg`} alt="" width="30" height="30"/>
            <h3>{space.name}</h3><p><strong>{space.action}</strong> {space.detail}</p>
          </div>)}
        </div>
      </section>

      <section className="guide-heist" aria-labelledby="guide-card-title">
        <div className="guide-heist-intro">
          <h2 id="guide-card-title">Playing your cards</h2>
          <p>Open <strong>My board</strong> to see your cards. A card drawn in round 1 becomes ready in round 2. Once you have a gift and a ready Steal, you can choose any other detective who holds a gift, even during someone else’s turn.</p>
        </div>
        <dl className="guide-cards">
          <div><dt><img src="/assets/steal.svg" alt="" width="26" height="26"/>Steal</dt><dd>On <strong>Live board</strong> or <strong>My board</strong>, choose <strong>Use Steal card</strong>. Select another gift holder and confirm. You exchange the gifts you each hold, whoever brought them. Both players receive a notification.<br/><a className="guide-lesson-link" href="#card-steal">Watch a Steal</a></dd></div>
          <div><dt><img src="/assets/firewall.svg" alt="" width="26" height="26"/>Firewall</dt><dd>One ready Firewall automatically blocks the first valid incoming Steal and spends both cards. If you have no Firewall left, the next valid Steal succeeds. Requests are processed in the order the game receives them.<br/><a className="guide-lesson-link" href="#card-firewall">Watch a Firewall block</a></dd></div>
        </dl>
        <details className="guide-exchange-detail"><summary>How does the final queue work?</summary><p>On Live board or My board, use <strong>Submit final Steal request</strong> and choose any other gift holder. You can cancel before the window closes. Choosing a new target puts your revised request at the back of the line. If someone else swaps with your target first, your request uses the gift your target now holds. A ready Firewall still protects its owner. Unused cards expire when the host confirms final ownership.</p></details>
      </section>

      <footer className="guide-return">
        {onReturn ? <button type="button" onClick={onReturn}><span aria-hidden="true">←</span> {returnLabel}</button> :
          <a href="/"><span aria-hidden="true">←</span> {returnLabel}</a>}
      </footer>
    </article>
  );
}
