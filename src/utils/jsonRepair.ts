/**
 * String-aware JSON cleanup and truncation-repair utilities for large LLM structured outputs.
 * Handles trailing commas, unescaped control characters inside strings, markdown fences,
 * and mid-stream MAX_TOKENS truncation without touching valid string literals.
 */

function stripMarkdownFences(raw: string): string {
  const trimmed = raw.replace(/^\uFEFF/, '').trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)(?:```)?$/i);
  const unfenced = fenceMatch ? fenceMatch[1].trim() : trimmed;
  const firstBrace = unfenced.indexOf('{');
  if (firstBrace === -1) return unfenced;
  return unfenced.slice(firstBrace);
}

/**
 * Escapes raw control characters inside JSON string literals and removes trailing commas
 * right before `}` or `]` outside of string literals.
 */
function sanitizeJsonText(input: string): string {
  let out = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const code = input.charCodeAt(i);

    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        out += ch;
        inString = false;
        continue;
      }
      if (ch === '\n') {
        out += '\\n';
        continue;
      }
      if (ch === '\r') {
        out += '\\r';
        continue;
      }
      if (ch === '\t') {
        out += '\\t';
        continue;
      }
      if (code < 0x20) {
        continue;
      }
      out += ch;
    } else {
      if (ch === '"') {
        inString = true;
        out += ch;
        continue;
      }
      if (ch === ',') {
        // Peek ahead past whitespace to see if this is a trailing comma before `}` or `]`
        let j = i + 1;
        while (j < input.length && /\s/.test(input[j])) j++;
        if (j < input.length && (input[j] === '}' || input[j] === ']')) {
          continue; // skip trailing comma
        }
      }
      out += ch;
    }
  }

  return out;
}

/**
 * Attempts to close a truncated JSON object/array cleanly so completed items can be salvaged.
 */
function closeTruncatedJson(input: string): string {
  // Trim trailing whitespace and incomplete escape
  let text = input.trimEnd();
  if (text.endsWith('\\')) {
    text = text.slice(0, -1);
  }

  // Track string state and container stack
  const stack: Array<'{' | '['> = [];
  let inString = false;
  let escaped = false;
  let lastValidEnd = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
        lastValidEnd = i + 1;
      }
    } else {
      if (ch === '"') {
        inString = true;
      } else if (ch === '{' || ch === '[') {
        stack.push(ch);
      } else if (ch === '}' || ch === ']') {
        if (stack.length > 0) stack.pop();
        lastValidEnd = i + 1;
      }
    }
  }

  // If truncated inside an unclosed string, close the string first
  if (inString) {
    text += '"';
  }

  // Strip dangling trailing separators or half-written property keys like `, "foo"` or `"foo":`
  let repaired = text
    .replace(/,\s*$/, '')
    .replace(/,\s*"[^"]*"\s*:\s*$/, '')
    .replace(/,\s*"[^"]*"\s*$/, '')
    .replace(/:\s*$/, ': null');

  // Recompute remaining unclosed containers on repaired text
  const openStack: Array<'{' | '['> = [];
  inString = false;
  escaped = false;
  for (let i = 0; i < repaired.length; i++) {
    const ch = repaired[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
    } else {
      if (ch === '"') inString = true;
      else if (ch === '{' || ch === '[') openStack.push(ch);
      else if (ch === '}' || ch === ']') openStack.pop();
    }
  }

  // Close remaining open containers in LIFO order
  for (let i = openStack.length - 1; i >= 0; i--) {
    repaired += openStack[i] === '{' ? '}' : ']';
  }

  // Run trailing-comma cleanup once more after closing
  repaired = sanitizeJsonText(repaired);

  // If still invalid, fall back to trimming back to the last complete `}` or `]`
  try {
    JSON.parse(repaired);
    return repaired;
  } catch {
    if (lastValidEnd > 0 && lastValidEnd < text.length) {
      let cut = text.slice(0, lastValidEnd).replace(/,\s*$/, '');
      const cutStack: Array<'{' | '['> = [];
      inString = false;
      escaped = false;
      for (let i = 0; i < cut.length; i++) {
        const ch = cut[i];
        if (inString) {
          if (escaped) escaped = false;
          else if (ch === '\\') escaped = true;
          else if (ch === '"') inString = false;
        } else {
          if (ch === '"') inString = true;
          else if (ch === '{' || ch === '[') cutStack.push(ch);
          else if (ch === '}' || ch === ']') cutStack.pop();
        }
      }
      for (let i = cutStack.length - 1; i >= 0; i--) {
        cut += cutStack[i] === '{' ? '}' : ']';
      }
      return sanitizeJsonText(cut);
    }
    return repaired;
  }
}

export interface ParsedGeminiJson<T> {
  data: T;
  repaired: boolean;
}

/**
 * Parses JSON output from Gemini Vision with progressive string-aware recovery for
 * markdown fences, trailing commas, unescaped newlines, and MAX_TOKENS truncation.
 */
export function parseGeminiJson<T>(rawText: string): ParsedGeminiJson<T> {
  const cleaned = stripMarkdownFences(rawText);

  // 1. Fast path: strictly valid JSON
  try {
    return { data: JSON.parse(cleaned) as T, repaired: false };
  } catch {
    // Continue to string-aware sanitation
  }

  // 2. Sanitize trailing commas & control chars inside strings
  const sanitized = sanitizeJsonText(cleaned);
  try {
    return { data: JSON.parse(sanitized) as T, repaired: true };
  } catch {
    // Continue to truncation salvage
  }

  // 3. Salvage truncated JSON by trimming dangling tail & closing open brackets/braces
  const closed = closeTruncatedJson(sanitized);
  return { data: JSON.parse(closed) as T, repaired: true };
}
