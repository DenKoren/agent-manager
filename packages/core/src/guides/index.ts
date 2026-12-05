import type { GuideDefinition } from './guide.js';
import { hermesGuide } from './hermes.js';

/** The registry of all guides. To add one: write its file, then add it here. */
export const guides: Record<string, GuideDefinition> = {
  [hermesGuide.topic]: hermesGuide,
};

export const guideTopics = Object.keys(guides);
