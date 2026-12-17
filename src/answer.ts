import 'dotenv/config';
import process from 'node:process';

export type EvidenceChunk = {
  path: string;
  start_line: number;
  end_line: number;
  content_preview: string;
};

/**
 * Reasoning agent: write an answer using ONLY the evidence chunks.
 */
export async function draftAnswerFromEvidence(
  question: string,
  chunks: EvidenceChunk[],
   previousDraft?: string,
  criticFeedback?: string,
): Promise<string> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    return 'GROQ_API_KEY missing. Cannot draft an answer.';
  }

  if (chunks.length === 0) {
    return 'I could not find relevant code for this question.';
  }

  const evidence = chunks
    .map(
      (c, i) =>
        `[${i + 1}] ${c.path}:${c.start_line}-${c.end_line}\n${c.content_preview}`,
    )
    .join('\n\n');

    // If this is a revision loop, inject the critic's critique into the instructions
  const reflectionSection =
    previousDraft && criticFeedback
      ? `
PREVIOUS DRAFT:
${previousDraft}
CRITIC FEEDBACK (WHY IT FAILED):
${criticFeedback}
INSTRUCTION FOR REVISION:
Carefully fix the issues noted by the Critic above. Ensure every claim strictly matches the EVIDENCE.
`
      : '';

   const prompt = `
You explain codebases in simple, plain English so even someone unfamiliar with the project can understand it right away.
Use ONLY the EVIDENCE below. Do not invent files, functions, or line numbers.
If evidence is weak, say what is uncertain.

Format your answer cleanly:
1. Start with 1-2 short, jargon-free sentences explaining what this code or repo actually does in everyday terms.
2. Follow with 2-4 concise bullet points explaining how it works in simple words (translate technical terms instead of dumping walls of raw variable names, unless asked).
3. When mentioning code, include the path and line range like index.js:1-12.
${reflectionSection}

QUESTION:
${question}

EVIDENCE:
${evidence}
`.trim();

    return await callGroq(prompt);
}

async function callGroq(prompt: string): Promise<string> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    return 'GROQ_API_KEY missing. Cannot draft an answer.';
  }

  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'openai/gpt-oss-20b',
      temperature: 0.2,
      messages: [{ role: 'user', content: prompt }],
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Groq answer error ${res.status}: ${body}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string; reasoning?: string } }>;
  };

  const message = data.choices?.[0]?.message;
  const text = (message?.content || message?.reasoning || '').trim();
  return text || 'Model returned an empty answer.';
}

// Writes a direct, natural answer when search finds 0 relevant code chunks
export async function draftNoMatchAnswer(question: string): Promise<string> {
  const prompt = `
The user asked a question about a code repository, and our search found NO matching code chunks above the relevance threshold.
Answer the user's question directly and naturally in 1-2 plain-English sentences based on that fact:
- If it's a yes/no question (like "Is X used?"), answer clearly ("No — there is no evidence that X is used in the indexed repository.").
- If they asked how/where something works, state plainly that no matching code for it was found in the indexed files.
- Never invent file names, line numbers, or features.

QUESTION:
${question}
`.trim();

  try {
    return await callGroq(prompt);
  } catch {
    return 'No matching code for this question was found in the indexed repository.';
  }
}