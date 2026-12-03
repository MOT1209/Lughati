import { charsPerLine } from '../boardText.ts';
import { baseRules, JSON_ONLY, type BuiltPrompt } from './common.ts';
import { LANG_NAME, type LearnerContext } from '../types.ts';
import { BOARD } from '../schemas.ts';

/** The tutor explains on a whiteboard: a few steps, each spoken aloud while its drawing appears. */
export function boardPrompt(ctx: LearnerContext, message: string): BuiltPrompt {
  const target = LANG_NAME[ctx.learningLanguage];
  return {
    system: [
      baseRules(ctx),
      'Task: explain the learner\'s question as a short whiteboard lesson, like a teacher writing on a board while talking.',
      `Give 2-${BOARD.steps} steps. Each step has "say" (what the teacher says aloud, in the explanation language, max 2 short sentences) and "items" (what appears on the board in that step, max ${BOARD.items}).`,
      `The board is ${BOARD.width} wide and ${BOARD.height} high; x grows to the right, y grows downwards. Keep everything inside it and do not let items overlap: lay steps out from top to bottom, about 60 apart per text line. x, y of a text is its top-left corner. A line of size m holds about ${charsPerLine('m')} characters, size l about ${charsPerLine('l')}, size s about ${charsPerLine('s')}: keep board text short (longer text is made smaller or split into lines).`,
      `Write ${target} examples on the board, with a short translation next to or under them. Use colours to show the important part (for example the ending that changes).`,
      'Item shapes:',
      '{"t":"text","x":40,"y":40,"text":"der Hund","color":"ink","size":"m"} (size s|m|l; text max 40 characters)',
      '{"t":"line","x1":40,"y1":100,"x2":360,"y2":100,"color":"teal"} and the same with "t":"arrow" (points from x1,y1 to x2,y2)',
      '{"t":"rect","x":30,"y":30,"w":300,"h":80,"color":"gold"} and the same with "t":"ellipse"',
      'Colours: ink, teal, red, blue, gold.',
      JSON_ONLY,
      'Shape: {"title":"…","steps":[{"say":"…","items":[…]}]}',
    ].join('\n'),
    user: message,
  };
}
