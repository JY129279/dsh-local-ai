// Derive DSH (pi-ai) compatibility settings and warnings from GGUF metadata.
export function buildProfile(meta, hasMmproj) {
  const warnings = [];
  const arch = String(meta?.arch || '').toLowerCase();
  let family = 'generic';
  let thinkingFormat = 'openai';
  if (/qwen3|qwen2|qwen35/.test(arch)) { family = 'qwen'; thinkingFormat = 'qwen-chat-template'; }
  else if (/deepseek/.test(arch)) { family = 'deepseek'; thinkingFormat = 'deepseek'; }
  else if (/llama|gemma|mistral|phi|falcon|internlm|chatglm|minicpm|granite|olmo|yi|baichuan|gpt2|bloom/.test(arch)) { family = 'generic'; thinkingFormat = 'openai'; }
  else if (arch) { warnings.push(`未识别的架构 "${arch}"，使用通用 OpenAI 兼容配置；如出现空回复或工具异常需要手动调整`); }
  if (!meta?.ok) warnings.push(`无法读取 GGUF 元数据：${meta?.error || '未知错误'}`);
  else {
    if (!meta.chatTemplate) warnings.push('模型未内嵌对话模板（tokenizer.chat_template），可能无法在 DSH 对话里正常使用；建议使用 Instruct/对话版本');
    if (!arch) warnings.push('GGUF 缺少 general.architecture 元数据');
  }
  return { arch, family, thinkingFormat, maxContext: Number(meta?.contextLength) || null, warnings };
}
