import { createContext, useContext, useRef, useState, type ReactNode } from 'react';
import type { Sample } from '@automate/core';
import { useAttachments } from '../ingestion/use-attachments';

/** The request being written, held above the pages so that visiting setup loses nothing. */
export interface TaskDraft {
  readonly prompt: string;
  setPrompt(text: string): void;
  /** Fill in a ready-made request. It can be replaced without asking until the person edits it. */
  fill(text: string): void;
  /** True when the box holds words the person wrote or changed. */
  readonly hasOwnText: boolean;
  /** True when there is anything to lose: own words, or a file that is not a sample. */
  readonly hasOwnWork: boolean;
  readonly isEmpty: boolean;
  readonly attachments: ReturnType<typeof useAttachments>;
  /** The sample this request came from, while its file is still attached. */
  readonly sampleId: string | undefined;
  /** Start over with a sample and its request. */
  loadSample(sample: Sample, file: File): void;
  /** Forget everything, because the task has started. */
  clear(): void;
}

const Context = createContext<TaskDraft | null>(null);

/** Build the draft. Nothing in it reaches browser storage. */
function useDraftState(): TaskDraft {
  const [prompt, setPrompt] = useState('');
  const readyMade = useRef('');
  const [sample, setSample] = useState<{ readonly id: string; readonly file: File } | null>(null);
  const attachments = useAttachments();
  const fill = (text: string): void => { readyMade.current = text; setPrompt(text); };
  const hasOwnText = prompt.trim() !== '' && prompt !== readyMade.current;
  return {
    prompt, setPrompt, fill, hasOwnText, attachments,
    hasOwnWork: hasOwnText || attachments.items.some(({ file }) => file !== sample?.file),
    isEmpty: prompt.trim() === '' && attachments.items.length === 0,
    sampleId: attachments.items.some(({ file }) => file === sample?.file) ? sample?.id : undefined,
    loadSample: (next, file) => {
      attachments.items.forEach(({ key }) => attachments.remove(key));
      attachments.add([file]);
      setSample({ id: next.id, file });
      fill(next.request);
    },
    clear: () => { attachments.clear(); setSample(null); fill(''); },
  };
}

/** Hold the draft for every page. @returns The provider. @example <TaskDraftProvider><Outlet /></TaskDraftProvider> */
export function TaskDraftProvider({ children }: { readonly children: ReactNode }) {
  return <Context.Provider value={useDraftState()}>{children}</Context.Provider>;
}

/** The draft of the next task. @returns The shared draft. @throws Error outside {@link TaskDraftProvider}. @example const draft = useTaskDraft(); */
export function useTaskDraft(): TaskDraft {
  const draft = useContext(Context);
  if (draft === null) throw new Error('useTaskDraft must be used inside TaskDraftProvider.');
  return draft;
}
