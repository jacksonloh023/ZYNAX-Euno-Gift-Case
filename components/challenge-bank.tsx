"use client";

import {useRef, type Dispatch, type FormEvent, type SetStateAction} from "react";
import {Button} from "./ui/button";
import type {Challenge} from "../lib/game";

type BankClue = Omit<Challenge, "answer"> & {answer?: string};
export type ChallengeDraft = {
  id: string;
  prompt: string;
  answer: string;
  seconds: string;
  previous: Challenge | null;
  feedback?: "saved" | "failed";
};
type Props = {
  bank: BankClue[];
  defaultSeconds: number;
  busy: boolean;
  error: string;
  draft: ChallengeDraft | null;
  setDraft: Dispatch<SetStateAction<ChallengeDraft | null>>;
  save: (challenge: Challenge, previous: Challenge | null) => Promise<boolean>;
};

function savedClue(clue: BankClue): Challenge {
  return {id: clue.id, prompt: clue.prompt, answer: clue.answer ?? "", duration: clue.duration};
}
function editClue(clue: Challenge): ChallengeDraft {
  return {id: clue.id, prompt: clue.prompt, answer: clue.answer, seconds: String(clue.duration), previous: clue};
}
function sameClue(a: Challenge | null, b: Challenge | null) {
  return a === b || !!a && !!b && a.id === b.id && a.prompt === b.prompt && a.answer === b.answer && a.duration === b.duration;
}

export function ChallengeBank({bank, defaultSeconds, busy, error, draft, setDraft, save}: Props) {
  const promptInput = useRef<HTMLTextAreaElement>(null);
  const answerInput = useRef<HTMLTextAreaElement>(null);
  const entry = draft && bank.find(row => row.id === draft.id);
  const latest = entry ? savedClue(entry) : null;
  const value = draft ? {id: draft.id, prompt: draft.prompt.trim(), answer: draft.answer.trim(), duration: Number(draft.seconds)} : null;
  const matchesSaved = sameClue(latest, value);
  const conflict = !!draft && !matchesSaved && !sameClue(draft.previous, latest);
  const acknowledged = !!draft && matchesSaved && !!draft.feedback;

  function blank(): ChallengeDraft {
    return {id: "clue-" + crypto.randomUUID(), prompt: "", answer: "", seconds: String(defaultSeconds), previous: null};
  }
  function select(clue?: BankClue) {
    setDraft(clue ? editClue(savedClue(clue)) : blank());
    promptInput.current?.setCustomValidity("");
    answerInput.current?.setCustomValidity("");
    promptInput.current?.focus();
  }
  function change(field: "prompt" | "answer" | "seconds", input: string) {
    const current = draft ?? blank();
    setDraft({...current, previous: matchesSaved ? latest : current.previous, [field]: input, feedback: undefined});
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft || !value || busy || conflict || matchesSaved) return;
    if (!value.prompt || !value.answer) {
      const missing = value.prompt ? answerInput.current : promptInput.current;
      missing?.setCustomValidity(value.prompt ? "Enter a reference answer." : "Enter a challenge prompt.");
      missing?.reportValidity();
      return;
    }
    const ok = await save(value, draft.previous);
    setDraft(current => current !== draft ? current : ok ? {...editClue(value), feedback: "saved"} : {...draft, feedback: "failed"});
  }
  return <section className="challenge-bank" aria-label="Challenge bank">
    <div className="challenge-bank-heading">
      <div><h2>Challenge bank</h2><p>Changes apply to future draws. A clue already on the board keeps its prompt, answer, and timer.</p></div>
      <Button variant="secondary" disabled={busy} onClick={() => select()}>Add challenge</Button>
    </div>
    <div className="challenge-bank-grid">
      <div className="challenge-list" aria-label="Saved challenges">
        {bank.map(clue => <button key={clue.id} type="button" disabled={busy}
          aria-current={draft?.id === clue.id ? "true" : undefined} onClick={() => select(clue)}>
          <strong>{clue.prompt}</strong><span>{clue.duration} seconds</span>
        </button>)}
      </div>
      <form className="challenge-bank-editor" aria-labelledby="challenge-editor-title" onSubmit={submit}>
        <h3 id="challenge-editor-title">{draft?.previous ? "Edit challenge" : "New challenge"}</h3>
        <label className="field"><span>Challenge prompt</span>
          <textarea ref={promptInput} rows={4} required maxLength={2000} value={draft?.prompt ?? ""} disabled={busy}
            onChange={e => {e.target.setCustomValidity(""); change("prompt", e.target.value);}}/>
        </label>
        <label className="field"><span>Host-only reference answer</span>
          <textarea ref={answerInput} rows={3} required maxLength={2000} value={draft?.answer ?? ""} disabled={busy}
            onChange={e => {e.target.setCustomValidity(""); change("answer", e.target.value);}}/>
        </label>
        <label className="field"><span>Answering time in seconds</span>
          <input type="number" min={3} max={3600} step={1} required value={draft?.seconds ?? defaultSeconds} disabled={busy}
            onChange={e => change("seconds", e.target.value)}/>
        </label>
        {conflict && <div className="challenge-bank-conflict">
          <p role="alert">The saved version changed while you were editing. Your draft is still in the fields above.</p>
          {latest && <dl><dt>Saved prompt</dt><dd>{latest.prompt}</dd><dt>Saved answer</dt><dd>{latest.answer}</dd>
            <dt>Saved answering time</dt><dd>{latest.duration} seconds</dd></dl>}
          <div className="button-row">
            {latest && <Button variant="secondary" disabled={busy} onClick={() => select(latest)}>Use saved version</Button>}
            <Button variant="secondary" disabled={busy} onClick={() => setDraft({...draft, previous: latest, feedback: undefined})}>Keep my draft</Button>
          </div>
        </div>}
        <Button type="submit" disabled={busy || !draft || matchesSaved || conflict}>{busy ? "Saving…" : "Save challenge"}</Button>
        {acknowledged && <p className="challenge-bank-saved" role="status">Challenge saved.</p>}
        {!conflict && !acknowledged && draft?.feedback === "failed" && <p role="alert">
          {error || "The save could not be confirmed."} Your draft is ready to retry.
        </p>}
      </form>
    </div>
  </section>;
}
