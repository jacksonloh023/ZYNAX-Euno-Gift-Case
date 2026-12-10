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

  function nextChapter() {
    const next = (index + 1) % chapters.length;
    select({index: next, playOnOpen: next !== 0});
    chapterButtons.current[next]?.focus();
  }

  return <section id="practice-round" className="round-rehearsal" aria-labelledby="practice-title" data-chapter={activeChapter.clip}>
    <header className="lesson-intro">
      <h2 id="practice-title">Watch a round. Try each step.</h2>
      <p>Follow Mei and Jo on the game screens. Each short recording pauses for a question you can try at your own pace.</p>
    </header>
    <ol className="lesson-chapters" aria-label="Video chapters">
      {chapters.map((chapter, i) => <li key={chapter.clip}>
        <button type="button" ref={el => {chapterButtons.current[i] = el;}}
          aria-current={i === index ? "step" : undefined} onClick={() => select({index: i, playOnOpen: false})}>
          <span aria-hidden="true">{String(i + 1).padStart(2, "0")}</span>
          {chapter.title}
        </button>
      </li>)}
    </ol>
    <RecordedStep key={activeChapter.clip} chapter={activeChapter} playOnOpen={playOnOpen} onNext={nextChapter}/>
  </section>;
}
