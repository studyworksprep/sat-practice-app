// The lesson builder's vocabulary: what each kind of block is called on
// the page, how it is described when a tutor adds one, and its tile.
//
// The stored block types (lesson_revision_blocks.block_type) never
// appear on screen. Admins and managers still see them in the advanced
// editor, which uses app/(admin)/admin/lessons/[lessonId]/block-meta.ts.

import type { ComponentType } from 'react';
import {
  BookOpenIcon,
  ClipboardCheckIcon,
  FlagIcon,
  GraphIcon,
  PlayIcon,
  QuestionBankIcon,
} from '@/lib/ui/icons';
import { toStrictNumber } from '@/lib/practice/spr-grade.mjs';
import { plainText } from '@/lib/lesson/blockAssist';

export type BlockType =
  | 'text'
  | 'video'
  | 'check'
  | 'question_link'
  | 'desmos_interactive'
  | 'lesson_complete';

export type Palette = 'navy' | 'pink' | 'success' | 'cyan' | 'math' | 'gold' | 'slate';

export type Content = Record<string, unknown>;

export type Block = {
  id: string;
  source_block_id?: string | null;
  block_type: string;
  sort_order?: number;
  content: Content;
};

export type BlockKind = {
  type: BlockType;
  label: string;
  /** One line under the label in the add menu. */
  blurb: string;
  icon: ComponentType<{ size?: number; className?: string }>;
  palette: Palette;
  /** Placeholder for the AI box on this kind of block. */
  assistPrompt: string | null;
};

export const BLOCK_KINDS: Record<BlockType, BlockKind> = {
  text: {
    type: 'text',
    label: 'Explanation',
    blurb: 'Teach an idea with text, math and pictures.',
    icon: BookOpenIcon,
    palette: 'navy',
    assistPrompt: 'Optional: tell the AI what to do, like "make this shorter" or "add an example with slope 3".',
  },
  video: {
    type: 'video',
    label: 'Video',
    blurb: 'Show a YouTube or Vimeo video.',
    icon: PlayIcon,
    palette: 'pink',
    assistPrompt: null,
  },
  check: {
    type: 'check',
    label: 'Quick question',
    blurb: 'Ask a question students answer right in the lesson.',
    icon: ClipboardCheckIcon,
    palette: 'success',
    assistPrompt: 'Optional: tell the AI what to do, like "write three more answer choices" or "make it harder".',
  },
  question_link: {
    type: 'question_link',
    label: 'SAT practice question',
    blurb: 'Pick a real question from the question bank.',
    icon: QuestionBankIcon,
    palette: 'cyan',
    assistPrompt: 'Describe the question you want, like "a hard question on linear equations".',
  },
  desmos_interactive: {
    type: 'desmos_interactive',
    label: 'Graphing activity',
    blurb: 'Have students type an equation into the Desmos calculator.',
    icon: GraphIcon,
    palette: 'math',
    assistPrompt: 'Optional: tell the AI what to do, like "have them graph a parabola that opens down".',
  },
  lesson_complete: {
    type: 'lesson_complete',
    label: 'Finish screen',
    blurb: 'A closing message with the button that completes the lesson.',
    icon: FlagIcon,
    palette: 'gold',
    assistPrompt: 'Optional: tell the AI what to do, like "sum up the main trick in one line".',
  },
};

export const ADDABLE_TYPES: BlockType[] = [
  'text',
  'check',
  'question_link',
  'video',
  'desmos_interactive',
  'lesson_complete',
];

export function kindFor(type: string): BlockKind {
  return (
    BLOCK_KINDS[type as BlockType] ?? {
      type: 'text',
      label: 'Block',
      blurb: '',
      icon: BookOpenIcon,
      palette: 'slate',
      assistPrompt: null,
    }
  );
}

/** The first words of a block, for its collapsed row and the AI's outline. */
export function summarize(block: Block, max = 110): string {
  const c = block.content ?? {};
  let text = '';
  if (block.block_type === 'text' || block.block_type === 'lesson_complete') text = plainText(c.html);
  else if (block.block_type === 'check') text = plainText(c.prompt);
  else if (block.block_type === 'video') text = plainText(c.caption) || plainText(c.url);
  else if (block.block_type === 'desmos_interactive') text = plainText(c.title) || plainText(c.instructions_html);
  else if (block.block_type === 'question_link') text = c.question_id ? 'A question from the question bank' : '';
  // Math is stored between \( \) markers; the row shows just the math.
  text = text.replace(/\\[()[\]]/g, '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * What still needs the tutor's attention on a block, in plain words.
 * These cover everything the simple forms can get wrong; anything else
 * the validator finds is reported as a general setup problem.
 */
export function blockProblems(block: Block): string[] {
  const c = block.content ?? {};
  const problems: string[] = [];
  const filled = (value: unknown) => plainText(value) !== '';

  if (block.block_type === 'text') {
    if (!filled(c.html) && !/<img/i.test(String(c.html ?? ''))) problems.push('Write the explanation.');
  } else if (block.block_type === 'video') {
    if (!filled(c.url)) problems.push('Paste the video link.');
  } else if (block.block_type === 'check') {
    if (!filled(c.prompt)) problems.push('Write the question.');
    if (c.input === 'numeric') {
      if (!Number.isFinite(toStrictNumber(c.answer))) problems.push('Enter a correct answer as a number, decimal, or fraction.');
      if (Array.isArray(c.accept) && c.accept.some((entry) => !Number.isFinite(toStrictNumber(entry)))) {
        problems.push('Fill in each additional answer as a number or remove the empty or invalid entry.');
      }
      if (c.tolerance != null && (typeof c.tolerance !== 'number' || !Number.isFinite(c.tolerance) || c.tolerance < 0)) {
        problems.push('Enter a rounding tolerance of zero or greater, or leave it blank.');
      }
    } else {
      const choices = Array.isArray(c.choices) ? c.choices : [];
      if (choices.length < 2) problems.push('Add at least two answer choices.');
      else if (choices.some((choice) => String(choice ?? '').trim() === '')) problems.push('Fill in every answer choice.');
    }
  } else if (block.block_type === 'question_link') {
    if (!c.question_id) problems.push('Choose a question.');
  } else if (block.block_type === 'desmos_interactive') {
    if (!filled(c.instructions_html)) problems.push('Write the instructions.');
    const validation = (c.validation ?? {}) as Content;
    if (
      validation.mode === 'equivalent' &&
      (!Array.isArray(validation.expected) || !String(validation.expected[0] ?? '').trim())
    ) {
      problems.push('Type what students should enter.');
    }
  }
  if (c.figure && typeof c.figure === 'object') {
    const figure = c.figure as Content;
    if (typeof figure.src !== 'string' || !figure.src.trim()) problems.push('Choose a picture to show beside this slide, or remove it.');
    if (typeof figure.alt !== 'string' || !figure.alt.trim()) problems.push('Describe the picture beside this slide.');
  }
  return problems;
}
