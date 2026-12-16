import { confirmedRelationPrompt } from "./confirmed-relation";
import { draftMaintenancePrompt } from "./draft-maintenance";
import { hotArticlePrompt } from "./hot-article";

export const promptRegistry = {
  [draftMaintenancePrompt.id]: draftMaintenancePrompt,
  [confirmedRelationPrompt.id]: confirmedRelationPrompt,
  [hotArticlePrompt.id]: hotArticlePrompt,
} as const;

export type PromptId = keyof typeof promptRegistry;

export type GatewayPrompt = {
  id: string;
  system: string;
  schema: object;
};

export function loadPrompt<Id extends PromptId>(id: Id): (typeof promptRegistry)[Id] {
  return promptRegistry[id];
}
