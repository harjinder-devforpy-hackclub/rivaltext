import { domainIn } from './utils/domain';

export type ForcedTool =
  | 'live_web_search'
  | 'describe_company'
  | 'run_competitor_battlecard'
  | 'compare_competitors'
  | 'find_switching_leads'
  | 'generate_attack_pack'
  | 'run_digest'
  | 'export_report';

export type ForcedIntent = { tool: ForcedTool; lookup: boolean };

const ownCapabilities = /^\s*(?:what can you do|what do you do|who are you|what are you|how are you|how does (?:this|rivaltext) work|how do you work|what is rivaltext)[\s!?.,]*$/i;
const smallTalk = /^\s*(?:hi|hiya|hello|hey|hey there|howdy|greetings|yo|sup|thanks|thank you|thx|ty|lol|lmao|ok|okay|cool|nice|great|good (?:morning|afternoon|evening)|what(?:'s|s)? up|how(?:'s|s)? going|how(?:'s|s)? it going)[\s!?.,]*$/i;

function bareDomain(text: string) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length !== 1) return undefined;
  return domainIn(text);
}

export function forcedToolFor(text: string, priorUsers: string[] = []): ForcedIntent | undefined {
  const value = text.trim();
  if (!value || smallTalk.test(value) || ownCapabilities.test(value)) return undefined;
  const lower = value.toLowerCase();
  const domain = domainIn(value);
  const bare = bareDomain(value);

  if (/\b(?:export|send report|export report|share report|report link|war[- ]?room link)\b/i.test(value)) {
    return { tool: 'export_report', lookup: false };
  }
  if (/^\s*(?:brief|digest|watch digest|run digest|executive summary)\s*[!.,?]*$/i.test(value)) {
    return { tool: 'run_digest', lookup: false };
  }
  if (/\b(?:switching leads?|buyer[- ]poach|poach(?:ing)?|switching radar|who(?:'s| is| are) complaining|complaints? about)\b/i.test(value)
    || (/\b(?:find|get|show|pull|search for)\b/i.test(value) && /\bleads?\b/i.test(value))) {
    return { tool: 'find_switching_leads', lookup: false };
  }
  if (/\b(?:attack[- ]?pack|ad hooks?|landing[- ]?(?:page )?hero|switch(?:ing)? page copy)\b/i.test(value)) {
    return { tool: 'generate_attack_pack', lookup: false };
  }
  if (/\b(?:vs\.?|versus|compare|comparison|head[- ]to[- ]head)\b/i.test(value)) {
    return { tool: 'compare_competitors', lookup: false };
  }
  if (/\b(?:battlecard|scout|competitor check|full check|competitor analysis|check (?:out )?|research|analy[sz]e|deep dive|teardown|scan)\b/i.test(value)
    && !/\b(?:saved|cached|previous|earlier|existing|what did i save)\b/i.test(value)) {
    return { tool: 'run_competitor_battlecard', lookup: false };
  }

  const descriptionQuestion = /\b(?:what(?:'s| is| are)|whats|who (?:is|makes|owns|runs|founded)|tell me about|know about|learn about|info(?:rmation)? about|explain|describe|what does .+ do)\b/i.test(lower);
  const alternatives = /\b(?:any )?alternatives?(?:\s+(?:to|of|for))?\b|\binstead of\b|\bcompetitors?(?:\s+(?:of|to|for))?\b|\bsimilar to\b/i.test(lower);
  const recent = /\b(?:latest|recent(?:ly)?|new (?:model|product|launch|feature|version|release)|launch(?:ed|ing)?|released?|news|today|this week|current(?:ly)?|right now|2025|2026)\b/i.test(lower);
  const didFact = /\b(?:did|has|have) .+ (?:launch|release|announce|ship|raise|acquire|buy|change|update)\b/i.test(lower);

  if (recent || didFact || alternatives) return { tool: 'live_web_search', lookup: true };

  if (descriptionQuestion) {
    if (domain && !alternatives) return { tool: 'describe_company', lookup: true };
    return { tool: 'live_web_search', lookup: true };
  }

  if (bare) {
    const previous = (priorUsers.at(-1) ?? '').toLowerCase();
    const previousQuestion = /\b(?:what|who|tell me|know about|explain|how does|is)\b/i.test(previous)
      && !/\b(?:battlecard|scout|check|watch|compare|leads|attack|export)\b/i.test(previous);
    if (previousQuestion) return { tool: 'describe_company', lookup: true };
    return { tool: 'run_competitor_battlecard', lookup: false };
  }

  return undefined;
}
