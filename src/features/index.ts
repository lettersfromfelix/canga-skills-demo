import type { ListFeatureFactory } from '../list-shell/feature';
import { readArchiveFeature } from './read-archive';
import { searchFeature } from './search';
import { tagsFeature } from './tags';

/** Every feature, in the order their controls appear above the list. Each feature edits only its own folder. */
export const features: readonly ListFeatureFactory[] = [readArchiveFeature, searchFeature, tagsFeature];
