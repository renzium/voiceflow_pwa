import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { initialState, toHistory, voiceReducer } from "./shared/voiceMachine";
import { describeSpeechError } from "./shared/speechErrors";
import type { Scenario } from "./shared/types";
import { AssistantError, DemoAssistant, createAssistant } from "./assistant";
import {
  createRecognition,
  primeSpeech,
  speak,
  stopSpeaking,
  transcriptOf,
  voiceInputAvailable,
  type Recognition,
} from "./speech";

let seq = 0;
const nextId = (prefix: string) => `${prefix}_${Date.now()}_${seq++}`;

/**
 * Web version of the voice loop: browser speech recognition -> assistant
 * (AI model or demo) -> browser text-to-speech. State transitions all go through
 * the same `voiceReducer` the mobile app uses.
 */
export function useVoiceFlow() {
  const [state, dispatch] = useReducer(voiceReducer, initialState);
  const stateRef = useRef(state);
  stateRef.current = state;

  const assistantRef = useRef(createAssistant());
  const assistant = assistantRef.current;
  const [scenario, setScenarioState] = useState<Scenario>("success");

  // Latest recognized text for the current listening session.
  const transcriptRef = useRef("");
  // The recognizer for the open session. Events from any other instance are stale.
  const recognitionRef = useRef<Recognition | null>(null);
  // Bumped whenever a new turn starts or the conversation resets, so replies
  // from an abandoned turn are never applied or spoken.
  const turnRef = useRef(0);

  const setScenario = useCallback(
    (s: Scenario) => {
      if (assistant instanceof DemoAssistant) assistant.scenario = s;
      setScenarioState(s);
    },
    [assistant],
  );

  const respond = useCallback(
    async (utterance: string) => {
      const snapshot = stateRef.current;
      const turn = turnRef.current;
      try {
        const response = await assistant.converse({
          history: toHistory(snapshot),
          utterance,
          list: snapshot.list,
        });
        if (turn !== turnRef.current) return;
        dispatch({ type: "REPLY", response, id: nextId("a") });
        await speak(response.reply);
        if (turn !== turnRef.current) return;
        dispatch({ type: "SPEAK_DONE" });
      } catch (e) {
        if (turn !== turnRef.current) return;
        const message = e instanceof AssistantError ? e.message : "Something went wrong. Please try again.";
        dispatch({ type: "FAIL", message });
      }
    },
    [assistant],
  );

  /** Ends the open recognition session without producing an utterance. */
  const closeSession = () => {
    const r = recognitionRef.current;
    recognitionRef.current = null;
    r?.abort();
  };

  const startListening = useCallback(() => {
    const { phase } = stateRef.current;
    if (phase.kind === "Listening" || phase.kind === "Thinking") return;
    primeSpeech();
    turnRef.current += 1;
    if (phase.kind === "Speaking") {
      // Barge-in: tapping the mic while the assistant talks interrupts it.
      stopSpeaking();
      dispatch({ type: "SPEAK_DONE" });
    }
    if (phase.kind === "Error") dispatch({ type: "DISMISS" });

    const r = createRecognition();
    if (!r) return;
    transcriptRef.current = "";
    recognitionRef.current = r;

    r.onresult = (e) => {
      if (recognitionRef.current !== r) return;
      const text = transcriptOf(e.results);
      transcriptRef.current = text;
      dispatch({ type: "PARTIAL", text });
    };
    r.onend = () => {
      if (recognitionRef.current !== r) return;
      recognitionRef.current = null;
      const text = transcriptRef.current.trim();
      // Read state before dispatching: history must not include this utterance yet.
      if (text) void respond(text);
      dispatch({ type: "LISTEN_END", text, id: nextId("u") });
    };
    r.onerror = (e) => {
      if (recognitionRef.current !== r) return;
      recognitionRef.current = null;
      const message = describeSpeechError(e.error === "audio-capture" ? "busy" : e.error);
      if (message) dispatch({ type: "FAIL", message });
      else dispatch({ type: "CANCEL" });
    };

    dispatch({ type: "LISTEN_START", now: Date.now() });
    try {
      r.start();
    } catch {
      recognitionRef.current = null;
      dispatch({ type: "FAIL", message: "Couldn't start the microphone. Please try again." });
    }
  }, [respond]);

  /** Stop listening and use what was heard. */
  const stopListening = useCallback(() => {
    recognitionRef.current?.stop();
  }, []);

  /** Stop listening and discard what was heard. */
  const cancelListening = useCallback(() => {
    closeSession();
    dispatch({ type: "CANCEL" });
  }, []);

  /** Typed input. Works in every browser. */
  const submitText = useCallback(
    (raw: string) => {
      const text = raw.trim();
      const { phase } = stateRef.current;
      if (!text || phase.kind === "Listening" || phase.kind === "Thinking") return;
      primeSpeech();
      turnRef.current += 1;
      if (phase.kind === "Speaking") stopSpeaking();
      // Read state before dispatching: history must not include this utterance yet.
      void respond(text);
      dispatch({ type: "SUBMIT_TEXT", text, id: nextId("u") });
    },
    [respond],
  );

  const dismissError = useCallback(() => dispatch({ type: "DISMISS" }), []);

  const reset = useCallback(() => {
    turnRef.current += 1;
    closeSession();
    stopSpeaking();
    dispatch({ type: "RESET" });
  }, []);

  // Stop listening and speaking if the page goes away.
  useEffect(
    () => () => {
      closeSession();
      stopSpeaking();
    },
    [],
  );

  return {
    state,
    mode: assistant.mode,
    voiceInputAvailable,
    scenario,
    setScenario,
    startListening,
    stopListening,
    cancelListening,
    submitText,
    dismissError,
    reset,
  };
}
