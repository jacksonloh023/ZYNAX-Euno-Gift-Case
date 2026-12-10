"use client";

import {useEffect, useRef, useState} from "react";
import "./round-rehearsal.css";

const chapters = [
  {
    clip: "player-roll", title: "The first roll", screen: "My board & projector",
    introduction: "Watch Mei roll a 4. Follow the marker from space 01 to the clue on 05.",
    transcript: "It’s Mei Tan’s turn. She uses Roll the dice. The shared board moves four spaces clockwise from 01 to 05 and opens a clue asking which tool helps a detective read a tiny fingerprint. Mei can answer ‘a magnifying glass’ aloud.",
    question: "You’re Mei. The clue is on screen. What do you do?",
    answers: ["Roll again", "Answer aloud"], correct: "Answer aloud",
    retry: "You get one roll on this turn. Give the host your answer to the clue.",
    feedback: "The host listens to Mei’s answer and decides whether it passes.",
    next: "Watch the host verdict",
  },
  {
    clip: "host-verdict", title: "The host’s verdict", screen: "Host desk",
    introduction: "Follow the host’s two clicks. Selecting a verdict and confirming it are separate actions.",
    transcript: "The host reads the clue and hears Mei’s answer. The host selects Pass, then confirms it. Mei receives gift #24. If the host confirms Fail, the gift stays sealed.",
    question: "You’re the host. You’ve selected Pass. How do you publish it?",
    answers: ["Confirm Pass", "Wait for the timer"], correct: "Confirm Pass",
    retry: "The timer only closes the answer window. The host still has to confirm a verdict.",
    feedback: "The confirmed verdict is now visible to the player and projector.",
    next: "Watch the next roll",
  },
  {
    clip: "next-roll", title: "The next detective", screen: "Live board",
    introduction: "Watch where Jo starts. Mei left the shared marker on 05.",
    transcript: "Jo Lim takes over with the marker on space 05. Jo rolls a 2. The marker crosses 06 and stops on 07, an Evidence vault. Jo receives gift #11.",
    question: "Jo rolls a 2 from space 05. Where does the marker land?",
    answers: ["Space 03", "Space 07"], correct: "Space 07",
    retry: "Count two spaces from Mei’s landing. The first step is 06.",
    feedback: "Correct. Jo moves from 05 through 06 to 07. The next roll will start on 07.",
    next: "Watch a Steal",
  },
  {
    clip: "card-steal", title: "Play a Steal", screen: "My board & host desk",
    introduction: "It’s Mei’s turn during Heist. Watch the gift numbers on both screens when she plays a Steal.",
    transcript: "Mei holds gift #24. On My board she taps Use Steal card, selects Jo Lim’s #11 and confirms the exchange attempt. Mei now holds #11 and Jo holds #24. The host sees both gifts locked for this round. Mei’s Steal is spent.",
    question: "Mei and Jo have swapped. When do their gifts unlock for another board turn?",
    answers: ["On the next turn", "In the next round"], correct: "In the next round",
    retry: "A successful Steal locks both gifts for the rest of this round.",
    feedback: "Both locks clear when the next board round begins.",
    next: "Watch Firewall",
  },
  {
    clip: "card-firewall", title: "Block with Firewall", screen: "My board & host desk",
    introduction: "Try the same Heist turn with one difference. This time Jo holds a Firewall.",
    transcript: "On My board, Jo holds #11 and a Firewall. Mei tries to Steal Jo’s gift with her #24. When she confirms, Jo’s Firewall blocks the exchange automatically. The host sees the block in Recent activity. Jo’s phone still shows #11 as Available. Mei keeps #24, and both cards are spent.",
    question: "Mei plays a valid Steal against Jo. What should Jo do with the Firewall?",
    answers: ["Let Firewall activate automatically", "Ask the host to activate it"], correct: "Let Firewall activate automatically",
    retry: "The game checks Jo’s hand when Mei confirms the exchange.",
    feedback: "The Firewall blocks one valid incoming Steal automatically.",
    next: "Watch the final swap",
  },
  {
    clip: "final-swap", title: "The final swap", screen: "My board & host desk",
    introduction: "In this final-window example, Mei still has a Steal. Follow her request from her phone to the host’s queue.",
    transcript: "The host opens the final request window. Mei holds #24. She selects Submit final Steal request, chooses Sana Lee with #37, and submits. The host closes submissions, resolves the next request and confirms final ownership. Mei finishes with #37, and Sana with #24.",
    question: "Mei has submitted her target. When do the gifts change owners?",
    answers: ["When Mei submits her target", "When the host resolves the swap"], correct: "When the host resolves the swap",
    retry: "Submission puts Mei in the queue. She can still change or cancel the request while the window is open.",
    feedback: "The host resolves requests in playing order, then confirms final ownership for pickup.",
    next: "Watch gift pickup",
  },
  {
    clip: "gift-pickup", title: "Gift pickup", screen: "My board & host desk",
    introduction: "Follow Mei’s confirmed gift #37 from her phone to the host’s pickup checklist.",
    transcript: "Mei shows her final gift, #37, on My board. The host opens Gift pickup and searches for #37. The matching row names Mei Tan. When she receives the gift, the host marks it collected. The count changes from 0 of 4 to 1 of 4.",
    question: "The host has found Mei and #37 on the checklist. When should the host mark it collected?",
    answers: ["When final ownership is confirmed", "At handover"], correct: "At handover",
    retry: "Final ownership tells the helper which gift to give Mei. Collection records when Mei actually receives it.",
    feedback: "Mei shows the final number on her phone. The host checks it against the gift and records the handover.",
    next: "Restart walkthrough",
  },
] as const;

type Chapter = (typeof chapters)[number];

function RecordedStep({chapter, playOnOpen, onNext}: {chapter: Chapter; playOnOpen: boolean; onNext: () => void}) {
  const video = useRef<HTMLVideoElement>(null);
  const prompt = useRef<HTMLLegendElement>(null);
  const focusPrompt = useRef(false);
  const [practice, setPractice] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const correct = answer === chapter.correct;

  // The browser can finish loading the first clip before React attaches onError.
  useEffect(() => {
    if (video.current?.error) setUnavailable(true);
  }, []);

  useEffect(() => {
    if (practice && focusPrompt.current) prompt.current?.focus();
  }, [practice]);

  function openPractice() {
    video.current?.pause();
    focusPrompt.current = true;
    setPractice(true);
  }

  return <div className="lesson-step">
    <div className="lesson-recording">
      <video ref={video} controls playsInline muted autoPlay={playOnOpen} preload="metadata"
        src={`/guide-media/${chapter.clip}.mp4`}
        poster={chapter.clip === "player-roll" ? "/guide-media/player-roll.webp" : undefined}
        aria-label={chapter.title + " on " + chapter.screen} aria-describedby="lesson-caption"
        onEnded={() => setPractice(true)} onError={() => setUnavailable(true)} />
    </div>
    <div className="lesson-notes">
      <div className="lesson-caption" id="lesson-caption">
        <h3>{chapter.screen}</h3>
        <p>{chapter.introduction}</p>
      </div>
      <details className="lesson-transcript">
        <summary>Read transcript</summary>
        <p>{chapter.transcript}</p>
      </details>
    </div>
    {unavailable && <p role="status" className="lesson-video-error">The video couldn’t load. You can follow the transcript and try this step.</p>}
    <div className="lesson-activity">
      {practice ? <>
        <fieldset className="lesson-question">
          <legend ref={prompt} tabIndex={-1}>{chapter.question}</legend>
          {chapter.answers.map(option => <button type="button" key={option}
            aria-pressed={answer === option} onClick={() => setAnswer(option)}>{option}</button>)}
        </fieldset>
        <div aria-live="polite" aria-atomic="true" className="lesson-feedback">
          {answer && (correct ? chapter.feedback : chapter.retry)}
        </div>
        {correct && <button type="button" className="lesson-next" onClick={onNext}>{chapter.next} <span aria-hidden="true">→</span></button>}
      </> : <button type="button" className="lesson-next" onClick={openPractice}>Try this step <span aria-hidden="true">→</span></button>}
    </div>
  </div>;
}

export function RoundRehearsal() {
  const [{index, playOnOpen}, select] = useState({index: 0, playOnOpen: false});
  const activeChapter = chapters[index];
  const chapterButtons = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    function readChapterLink() {
      const fragment = window.location.hash.slice(1);
      const chapter = !fragment || fragment === "practice-round" ? 0 : chapters.findIndex(item => item.clip === fragment);
      if (chapter < 0) return;
      select({index: chapter, playOnOpen: false});
      if (fragment) document.getElementById(fragment)?.scrollIntoView({block: "start"});
    }
    readChapterLink();
    window.addEventListener("hashchange", readChapterLink);
    return () => window.removeEventListener("hashchange", readChapterLink);
  }, []);

  function openChapter(chapter: number, play: boolean) {
    select({index: chapter, playOnOpen: play});
    window.history.replaceState(window.history.state, "", "#" + chapters[chapter].clip);
  }

  function nextChapter() {
    const next = (index + 1) % chapters.length;
    openChapter(next, next !== 0);
    chapterButtons.current[next]?.focus();
  }

  return <section id="practice-round" className="round-rehearsal" aria-labelledby="practice-title" data-chapter={activeChapter.clip}>
    <header className="lesson-intro">
      <h2 id="practice-title">Watch the game. Try each step.</h2>
      <p>Choose a chapter to see a turn, a card exchange or the gift handover. Each recording ends with a question.</p>
    </header>
    <ol className="lesson-chapters" aria-label="Video chapters">
      {chapters.map((chapter, i) => <li key={chapter.clip}>
        <button type="button" id={chapter.clip} ref={el => {chapterButtons.current[i] = el;}}
          aria-current={i === index ? "step" : undefined} onClick={() => openChapter(i, false)}>
          <span aria-hidden="true">{String(i + 1).padStart(2, "0")}</span>
          {chapter.title}
        </button>
      </li>)}
    </ol>
    <RecordedStep key={activeChapter.clip} chapter={activeChapter} playOnOpen={playOnOpen} onNext={nextChapter}/>
  </section>;
}
