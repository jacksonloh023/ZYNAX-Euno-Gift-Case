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
    clip: "card-steal", title: "Play a Steal", screen: "Live board, My board & host desk",
    introduction: "Mei has a gift and a ready Steal. Watch what happens when she uses it during another detective’s turn.",
    transcript: "Mei has gift #24 and a ready Steal. On her signed-in Live board she opens Use Steal card, selects Sam’s #41 and confirms. Mei gets #41. Sam’s My board shows that he gave #41 and received #24. The host sees the exchange in Recent activity.",
    question: "Mei drew a Steal in round 1. If she and Sam both have gifts, when can she use it?",
    answers: ["As soon as round 2 starts", "After the host approves it"], correct: "As soon as round 2 starts",
    retry: "New cards become ready the following round. The game checks the gifts when Mei confirms.",
    feedback: "Mei can choose any other gift holder from Live board or My board, even while someone else takes their turn.",
    next: "Watch Firewall",
  },
  {
    clip: "card-firewall", title: "Block with Firewall", screen: "My board & projector",
    introduction: "Mei and Sam both want Jo’s gift. Watch Jo’s one Firewall at work, then follow both attempts onto the projector when round 3 starts.",
    transcript: "In round 2, Mei tries to take Jo’s gift #11. Jo’s Firewall blocks the Steal automatically. Mei keeps #24 and Jo keeps #11. Sam tries next. Jo has used her only Firewall, so Sam takes #11 and Jo receives his #41. When the host advances to round 3, the projector shows the Round 2 Steal recap. First it shows Jo blocking Mei. Then it shows Sam taking #11 and giving Jo #41.",
    question: "Round 3 begins. The projector shows Jo blocking Mei’s Steal. Which attempt comes next in the recap?",
    answers: ["Jo blocks it too", "Sam swaps with Jo"], correct: "Sam swaps with Jo",
    retry: "One ready Firewall blocks one valid incoming Steal. Jo’s card was spent on Mei’s request.",
    feedback: "Sam received #11 and Jo received #41. The projector lists the two attempts in the order the game received them.",
    next: "Watch the final swap",
  },
  {
    clip: "final-swap", title: "The final swap", screen: "My board & host desk",
    introduction: "Jo and Mei both request Sana’s gift. Follow their requests from their phones to the host’s queue.",
    transcript: "The host opens the final window. Jo requests Sana first, then Mei requests Sana while Sana still holds #11. At close, Jo swaps #37 for Sana’s #11. Mei’s request runs next, so she receives the #37 Sana now holds and gives Sana #24. The host confirms final ownership for pickup.",
    question: "The final window closes with more than one request. Which request is processed first?",
    answers: ["The first request received", "The first player in the roster"], correct: "The first request received",
    retry: "Each request takes its place in line when the game accepts it.",
    feedback: "The game works down the queue, checking the current gifts and Firewalls before each exchange.",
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
