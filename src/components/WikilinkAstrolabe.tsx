import React, { Suspense, lazy, useEffect, useState } from 'react';
import type { ColorPresetId } from '../types/editor';
import type { WikilinkOccurrence } from '../utils/wikilinkHelpers';

export interface WikilinkAstrolabeDocEntry {
  path: string;
  links: readonly WikilinkOccurrence[];
}

export interface WikilinkAstrolabeProps {
  open: boolean;
  onClose: () => void;
  currentDocPath: string | null;
  indexedWikilinkDocs: readonly WikilinkAstrolabeDocEntry[];
  darkMode: boolean;
  colorPreset: ColorPresetId;
  onOpenDoc: (filePath: string) => void;
  onOpenInSplitView: (filePath: string) => void;
  onCreateMissingDoc: (target: string) => void;
}

const LazyWikilinkAstrolabeDialog = lazy(() =>
  import('./optical/WikilinkAstrolabeDialog').then((m) => ({
    default: m.WikilinkAstrolabeDialog,
  }))
);

export const WikilinkAstrolabe = React.memo(function WikilinkAstrolabe(
  props: WikilinkAstrolabeProps
) {
  const [hasOpened, setHasOpened] = useState(props.open);

  useEffect(() => {
    if (props.open) {
      setHasOpened(true);
    }
  }, [props.open]);

  if (!props.open && !hasOpened) {
    return null;
  }

  return (
    <Suspense fallback={null}>
      <LazyWikilinkAstrolabeDialog {...props} />
    </Suspense>
  );
});
