import React, { Suspense, lazy, useEffect, useState } from 'react';
import type { ColorPresetId } from '../types/editor';

export interface WordGoalVialProps {
  open: boolean;
  onClose: () => void;
  wordCount: number;
  targetWords: number;
  onChangeTarget: (nextTarget: number) => void;
  darkMode: boolean;
  colorPreset: ColorPresetId;
}

const LazyWordGoalVialDialog = lazy(() =>
  import('./optical/WordGoalVialDialog').then((m) => ({
    default: m.WordGoalVialDialog,
  }))
);

export const WordGoalVial = React.memo(function WordGoalVial(props: WordGoalVialProps) {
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
      <LazyWordGoalVialDialog {...props} />
    </Suspense>
  );
});
