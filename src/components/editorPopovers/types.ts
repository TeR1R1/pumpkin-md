import type {
  SlashCommandFilterTab,
  SlashCommandGroup,
  SlashCommandItem,
} from '../../utils/slashCommands';

export type { SlashCommandFilterTab, SlashCommandGroup, SlashCommandItem };

export interface SlashMenuState {
  open: boolean;
  x: number;
  y: number;
  anchorTop?: number;
  triggerIndex: number;
  query: string;
  selectedIndex: number;
  activeGroup?: SlashCommandFilterTab;
}

export interface WikilinkMenuState extends SlashMenuState {
  isEmbed?: boolean;
}

export interface TagSuggestMenuState {
  open: boolean;
  x: number;
  y: number;
  anchorTop?: number;
  triggerIndex: number;
  query: string;
  selectedIndex: number;
}

export type LineHelperAction =
  | {
      type: 'math';
      expression: string;
      result: string;
    }
  | {
      type: 'url';
      url: string;
    };
