// Sanitized, zero-dependency Council / citizen composer hook for Input Engine.
// Connects any mounted Input Engine composer to a multi-citizen Council room
// (worldviews, lessons, room-scoped debate, reflection, and persona tuning)
// without coupling to any private host backend.

export const DEFAULT_COUNCIL_CITIZENS = Object.freeze([
  {
    id: 'orchestrator',
    name: 'Orchestrator',
    role: 'Synthesis & priority guard',
    accent: '#b45309',
    worldview: 'Keep the Personal Operating System simple, aligned to owner priorities, and grounded in verified evidence.',
    lessons: ['Verify live state before reporting done', 'Decompose independent workstreams in parallel'],
  },
  {
    id: 'research',
    name: 'Research',
    role: 'Primary-source depth',
    accent: '#1d4ed8',
    worldview: 'Anchor every claim in primary sources, physical constraints, and quantitative comparisons.',
    lessons: ['Separate observed measurements from forecasts', 'Cite exact primary sources inline'],
  },
  {
    id: 'build',
    name: 'Build',
    role: 'Engineering & simplicity',
    accent: '#047857',
    worldview: 'Ship the fewest moving parts that work, with day-one deploy guards and clean verification.',
    lessons: ['Never deploy from a dirty tree', 'Verify desktop and mobile viewports before closing'],
  },
  {
    id: 'network',
    name: 'Network',
    role: 'Relationships & follow-through',
    accent: '#4f46e5',
    worldview: 'Maintain durable relationships with clear context, timely follow-ups, and zero generic outreach.',
    lessons: ['Tie every follow-up to a real prior commitment', 'Keep outreach concise and easy to decline'],
  },
  {
    id: 'operations',
    name: 'Operations',
    role: 'Schedules, cashflow & reliability',
    accent: '#0f766e',
    worldview: 'Guard downside risk, track recurring commitments, and keep routines deterministic.',
    lessons: ['Flag recurring billing drift early', 'Prefer zero-token deterministic checks over polling'],
  },
  {
    id: 'health',
    name: 'Health',
    role: 'Training, sleep & recovery',
    accent: '#15803d',
    worldview: 'Protect sleep, recovery, and sustainable training load before chasing short-term intensity.',
    lessons: ['Adjust intensity when resting heart rate rises', 'Keep daily guidance concrete and actionable'],
  },
]);

const PROJECT_SLUG_RE = /^(?:[a-z0-9]+(?:-[a-z0-9]+)*)?$/;

export function normalizeCitizenId(id) {
  const clean = String(id ?? '').trim().toLowerCase();
  return clean === 'mkm' ? 'orchestrator' : clean;
}

export function createCouncilHook({
  room = 'personal-os-council',
  projectSlug = '',
  citizens = DEFAULT_COUNCIL_CITIZENS,
  activeCitizens = null,
  endpointBase = '/api/council',
  onAction = null,
} = {}) {
  const slug = String(projectSlug ?? '').trim().toLowerCase();
  if (slug && (slug.length > 80 || !PROJECT_SLUG_RE.test(slug))) {
    throw new TypeError('projectSlug must be lowercase kebab-case (max 80 chars).');
  }

  const roster = new Map();
  for (const c of citizens || DEFAULT_COUNCIL_CITIZENS) {
    const id = normalizeCitizenId(c?.id);
    if (!id) continue;
    roster.set(id, {
      id,
      name: c.name || id,
      role: c.role || '',
      accent: c.accent || '#0f6b5e',
      worldview: c.worldview || '',
      lessons: Array.isArray(c.lessons) ? [...c.lessons] : [],
    });
  }

  let currentRoom = String(room || 'personal-os-council').trim();
  let currentSlug = slug;
  let selectedIds = Array.isArray(activeCitizens) && activeCitizens.length
    ? activeCitizens.map(normalizeCitizenId).filter((id) => roster.has(id))
    : [...roster.keys()];
  if (!selectedIds.length) selectedIds = [...roster.keys()];

  function getGroupInfo() {
    return selectedIds.map((id) => ({ ...roster.get(id), lessons: [...roster.get(id).lessons] }));
  }

  function setRoom(nextRoom, nextSlug = currentSlug) {
    const s = String(nextSlug ?? '').trim().toLowerCase();
    if (s && (s.length > 80 || !PROJECT_SLUG_RE.test(s))) {
      throw new TypeError('projectSlug must be lowercase kebab-case (max 80 chars).');
    }
    currentRoom = String(nextRoom || currentRoom).trim();
    currentSlug = s;
    return getContext();
  }

  function setActiveCitizens(ids) {
    const next = (ids || []).map(normalizeCitizenId).filter((id) => roster.has(id));
    if (!next.length) throw new TypeError('At least one valid citizen must remain active.');
    selectedIds = [...new Set(next)];
    return getGroupInfo();
  }

  function getContext() {
    return {
      room: currentRoom,
      projectSlug: currentSlug || null,
      activeCitizens: [...selectedIds],
      citizenCount: selectedIds.length,
      endpointBase,
      availableActions: ['start', 'reflect', 'tune-persona'],
    };
  }

  function buildDebatePayload(topic, { agents = selectedIds } = {}) {
    const cleanTopic = String(topic ?? '').trim();
    if (!cleanTopic) throw new TypeError('Council debate requires a non-empty topic.');
    const chosen = (agents || selectedIds).map(normalizeCitizenId).filter((id) => roster.has(id));
    return {
      endpoint: `${endpointBase}/start`,
      method: 'POST',
      body: {
        topic: cleanTopic,
        room: currentRoom,
        projectSlug: currentSlug || undefined,
        agents: chosen.length ? chosen : [...selectedIds],
      },
    };
  }

  function buildReflectPayload({ threadId = null } = {}) {
    return {
      endpoint: `${endpointBase}/reflect`,
      method: 'POST',
      body: {
        room: currentRoom,
        projectSlug: currentSlug || undefined,
        threadId: threadId || undefined,
      },
    };
  }

  function buildTunePersonaPayload(agentId, instruction) {
    const id = normalizeCitizenId(agentId);
    if (!roster.has(id)) throw new TypeError(`Unknown citizen: ${agentId}`);
    const clean = String(instruction ?? '').trim();
    if (!clean) throw new TypeError('Persona tuning requires an instruction.');
    return {
      endpoint: `${endpointBase}/tune-persona`,
      method: 'POST',
      body: { agent: id, instruction: clean },
    };
  }

  function getCommands() {
    return [
      {
        name: '/citizens',
        description: 'Show active Council citizens, worldviews, and lessons',
        run: () => getGroupInfo()
          .map((c) => `**${c.name}** (${c.role}) · ${c.worldview}`)
          .join('\n'),
      },
      {
        name: '/council',
        description: 'Prepare a Council debate across active citizens',
        requiresArgs: true,
        run: (args) => {
          const payload = buildDebatePayload(args);
          onAction?.({ type: 'council:start', payload });
          return `Council debate queued in **${currentRoom}** with ${payload.body.agents.length} citizens (${payload.body.agents.join(', ')}): "${payload.body.topic}"`;
        },
      },
      {
        name: '/tune',
        description: 'Tune a citizen persona (usage: /tune build prefer smaller diffs)',
        requiresArgs: true,
        run: (args) => {
          const space = args.indexOf(' ');
          if (space === -1) return 'Usage: /tune <citizen> <instruction>';
          const agent = args.slice(0, space).trim();
          const instruction = args.slice(space + 1).trim();
          const payload = buildTunePersonaPayload(agent, instruction);
          onAction?.({ type: 'council:tune-persona', payload });
          return `Persona update staged for **${payload.body.agent}**: "${payload.body.instruction}"`;
        },
      },
    ];
  }

  return {
    getContext,
    getGroupInfo,
    setRoom,
    setActiveCitizens,
    buildDebatePayload,
    buildReflectPayload,
    buildTunePersonaPayload,
    getCommands,
  };
}
