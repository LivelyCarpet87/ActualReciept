/**
 * Streams the vision model, accumulating reasoning/content and looping on
 * tool calls until the model stops or MAX_ITERATIONS is hit. Yielded events
 * are consumed by the parse route's SSE response; the caller persists progress.
 */
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { llm, currentModel, tools, executeTool } from './parseCommon.ts';
import { learningEnabled } from './memory.ts';
import type { BudgetContext } from './types.ts';

const MAX_ITERATIONS = Number(process.env.MAX_PARSE_ITERATIONS || 50);

export async function* createParseStream({
  systemPrompt,
  messages,
  ctx,
  userId,
}: {
  systemPrompt: string;
  messages: ChatCompletionMessageParam[];
  ctx: BudgetContext;
  userId: string | null;
}) {
  const msgs: ChatCompletionMessageParam[] = [{ role: 'system', content: systemPrompt }, ...messages];
  let fullText = '';
  let streamLog = '';
  let iteration = 0;
  const client = llm(userId);
  // The remember tool only exists when the user enabled learning; hiding it
  // keeps the schema small for users who never opt in.
  const activeTools = learningEnabled(userId) ? tools : tools.filter(t => (t as { function?: { name?: string } }).function?.name !== 'remember');

  while (iteration < MAX_ITERATIONS) {
    const completion = await client.chat.completions.create({
      model: currentModel(userId),
      messages: msgs,
      tools: activeTools,
      stream: true,
      temperature: 0,
    });

    const toolCalls: {index:number; id:string; function:{name:string; arguments:string}}[] = [];
    let assistantContent = '';
    let finishReason: string | null = null;
    let reasoningSection = false;
    let reasoningAccum = '';

    for await (const chunk of completion) {
      const choice = chunk.choices?.[0];
      const delta = (choice?.delta || {}) as { reasoning?: string; reasoning_content?: string; content?: string | null; tool_calls?: { index?: number; id?: string; function: { name: string; arguments: string } }[] };
      const reasoningDelta = delta.reasoning || delta.reasoning_content || '';
      const contentDelta = delta?.content || '';

      if (reasoningDelta) {
        if (!reasoningSection) {
          yield { type: 'reasoning_start', data: '' };
          reasoningSection = true;
        }
        reasoningAccum += reasoningDelta;
        streamLog += reasoningDelta;
        yield { type: 'reasoning', data: reasoningDelta };
      } else if (reasoningSection && (contentDelta || finishReason)) {
        // end reasoning section when content starts or stream ends
        yield { type: 'reasoning_end', data: '' };
        reasoningSection = false;
      }

      if (contentDelta) {
        assistantContent += contentDelta;
        fullText += contentDelta;
        streamLog += contentDelta;
        yield { type: 'data', data: contentDelta };
      }

      if (delta?.tool_calls) {
        for (const tc of delta.tool_calls) {
          const idx = tc.index ?? 0;
          if (!toolCalls[idx]) {
            toolCalls[idx] = { index: idx, id: tc.id || '', function: { name: '', arguments: '' } };
          }
          const existing = toolCalls[idx];
          if (tc.id) existing.id = tc.id;
          if (tc.function?.name) existing.function.name = tc.function.name;
          if (tc.function?.arguments) existing.function.arguments += tc.function.arguments;
        }
      }

      finishReason = choice?.finish_reason || null;
      if (finishReason && finishReason !== 'tool_calls') break;
    }

    if (reasoningSection) {
      yield { type: 'reasoning_end', data: '' };
    }

    const validToolCalls = toolCalls.filter((tc): tc is {index:number; id:string; function:{name:string; arguments:string}} => !!tc && !!tc.function.name);

    if (finishReason === 'tool_calls' && validToolCalls.length) {
      for (const tc of validToolCalls) {
        const input = { name: tc.function.name, arguments: tc.function.arguments };
        yield { type: 'tool_call_input', data: input };
      }

      const assistantMsg: ChatCompletionMessageParam & { reasoning_content?: string } = {
        role: 'assistant',
        content: assistantContent || null,
        tool_calls: validToolCalls.map(tc => ({
          id: tc.id,
          type: 'function',
          function: { name: tc.function.name, arguments: tc.function.arguments }
        }))
      };
      if (reasoningAccum) {
        assistantMsg.reasoning_content = reasoningAccum;
      }
      msgs.push(assistantMsg);

      for (const tc of validToolCalls) {
        const fnName = tc.function.name;
        const args = JSON.parse(tc.function.arguments || '{}');
        const result = executeTool(fnName, args, { ...ctx, userId });
        yield { type: 'tool_call_output', data: { name: fnName, result } };
        msgs.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify({ result }) });
      }
      iteration++;
      continue;
    } else {
      yield { type: 'done', data: fullText, streamLog };
      return;
    }
  }
  yield { type: 'done', data: fullText, streamLog };
}
