import type { ListFeatureFactory } from '../../list-shell/feature';

// Not built yet: marking links read and archiving them is #14. This file and its folder belong to that feature.
export const readArchiveFeature: ListFeatureFactory = () => ({ name: 'read-archive' });
