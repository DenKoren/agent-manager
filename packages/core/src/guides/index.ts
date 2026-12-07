import type { GuideDefinition } from './guide.js';
import { hermesGuide } from './hermes.js';
import { hermesDesktopGuide } from './hermes-desktop.js';

/** The registry of all guides. To add one: write its file, then add it here. */
export const guides: Record<string, GuideDefinition> = {
  [hermesGuide.topic]: hermesGuide,
  [hermesDesktopGuide.topic]: hermesDesktopGuide,
};

export const guideTopics = Object.keys(guides);
