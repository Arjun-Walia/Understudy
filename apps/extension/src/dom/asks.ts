import { fits, type Kind } from '@understudy/core';
import { explicitLabel, labelOf, toWords } from './label';
import { radioGroup, radios } from './radio';
import { isElement, isField, SKIPPED, type Field } from './walk';

/** Far more than is sent. The worker cuts it, after it has been cleaned. */
const MAX_LABEL = 2_000;

/** How far up to look for the text that stands before a box. Beyond that it belongs to something else. */
const MAX_LEVELS = 4;

/** What a box asks for, in the words a person reads next to it. */
export function questionOf(el: Field): string {
  const label = isRadio(el) ? radioQuestion(el) : explicitLabel(el) || nearbyText(el) || labelOf(el);
  const hint = el.tagName === 'SELECT' ? emptyOption(el as HTMLSelectElement) : el.getAttribute('placeholder');
  const text = hint && !label.includes(hint) ? `${label} (${hint})` : label;
  return text.replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL);
}

/** Whether a box asks for this kind of value by name. Only then may a locked kind go in without asking. */
export function asksFor(el: Element, kind: Kind): boolean {
  if (!isField(el)) return fits(kind, labelOf(el));
  const question = questionOf(el);
  // The name of a box is for programs. It may speak only where the page says nothing to a person, who
  // otherwise could not see that it disagrees.
  return fits(kind, hasWords(question) ? question : [el.name, el.id].map(toWords).join(' '));
}

/** What one radio button stands for: its label, or the words that follow it. */
export function choiceOf(el: HTMLInputElement): string {
  return explicitLabel(el) || textOf(el.nextSibling) || textOf(el.nextElementSibling);
}

/**
 * Radio buttons are asked about together. Their question stands with the group or before its first button.
 * What stands at a button is an answer, so the labels of the buttons are passed over.
 */
function radioQuestion(el: HTMLInputElement): string {
  const group = radioGroup(el);
  if (group) return explicitLabel(group) || nearbyText(group);
  const buttons = radios(el);
  const answers = new Set<Node>(buttons.flatMap(({ labels }) => [...(labels ?? [])]));
  const first = buttons[0] ?? el;
  return nearbyText(first.closest('label') ?? first, answers) || toWords(el.name);
}

function isRadio(el: Field): el is HTMLInputElement {
  return el.type === 'radio';
}

/** The first choice of a list often says what the list is for: "Day", "Month". It stands for no value. */
function emptyOption(el: HTMLSelectElement): string {
  const [first] = el.options;
  return first && (first.value === '' || first.disabled) ? first.text.trim() : '';
}

/** The text just before a box: the cell to its left, or the line it stands on. Many forms have no labels. */
function nearbyText(el: Element, passOver: ReadonlySet<Node> = new Set()): string {
  const cell = el.closest('td, th');
  for (let before = cell?.previousElementSibling ?? null; before; before = before.previousElementSibling) {
    const text = textOf(before);
    if (text) return text;
  }
  let node: Node = el;
  for (let level = 0; level < MAX_LEVELS; level++) {
    for (let before = node.previousSibling; before; before = before.previousSibling) {
      if (passOver.has(before)) continue;
      const text = textOf(before);
      if (text) return text;
      // Another question's box: what stands before it belongs to it. Parts of one question follow each other.
      if (isElement(before) && !isField(before) && before.querySelector('input, select, textarea')) return '';
    }
    const parent: Node | null = node.parentNode;
    if (!parent || !isElement(parent) || ['FORM', 'BODY', 'TABLE'].includes(parent.tagName)) return '';
    if (parent.tagName === 'FIELDSET') return textOf(parent.querySelector(':scope > legend'));
    node = parent;
  }
  return '';
}

function textOf(node: Node | null): string {
  if (!node) return '';
  if (node.nodeType === Node.TEXT_NODE) return wordsOnly((node as Text).data);
  if (!isElement(node) || isField(node) || SKIPPED.has(node.tagName)) return '';
  if (node.querySelector('input, select, textarea')) return '';
  return node.checkVisibility() ? wordsOnly(node.textContent ?? '') : '';
}

/** A colon or a star between a question and its box is not the question. */
function wordsOnly(text: string): string {
  return hasWords(text) ? text.replace(/\s+/g, ' ').trim() : '';
}

function hasWords(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(text);
}
