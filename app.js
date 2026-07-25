(() => {
  'use strict';

  const Core = window.SatisfactoryCore;
  const REMOTE_DOCS_URLS = [
    'https://raw.githubusercontent.com/0xjc/SatisfactoryLP/master/Docs.json',
    'https://github.com/0xjc/SatisfactoryLP/raw/refs/heads/master/Docs.json'
  ];
  const CACHE_NAME = 'satisfactory-factory-planner-data-v1';
  const SOURCE_VERSION = 'Satisfactory v1.2.3.1 · Build 495413';

  const state = {
    model: null,
    allTargets: [],
    filteredTargets: [],
    unlockedRecipes: new Set(),
    relevantUnlockableIds: new Set(),
    resourceValues: new Map(),
    lastResult: null,
    usingDemoData: false,
    currentRateUnit: 'minute'
  };

  const els = {
    dataBadge: document.querySelector('#dataBadge'),
    itemSearch: document.querySelector('#itemSearch'),
    targetSelect: document.querySelector('#targetSelect'),
    recipeModeControl: document.querySelector('#recipeModeControl'),
    alternateBox: document.querySelector('#alternateBox'),
    alternateSearch: document.querySelector('#alternateSearch'),
    alternateList: document.querySelector('#alternateList'),
    selectRelevantAlternates: document.querySelector('#selectRelevantAlternates'),
    clearAlternates: document.querySelector('#clearAlternates'),
    resourceInputs: document.querySelector('#resourceInputs'),
    shardModeControl: document.querySelector('#shardModeControl'),
    directShardField: document.querySelector('#directShardField'),
    slugFields: document.querySelector('#slugFields'),
    powerShards: document.querySelector('#powerShards'),
    blueSlugs: document.querySelector('#blueSlugs'),
    yellowSlugs: document.querySelector('#yellowSlugs'),
    purpleSlugs: document.querySelector('#purpleSlugs'),
    compactLayout: document.querySelector('#compactLayout'),
    calculateButton: document.querySelector('#calculateButton'),
    validationMessage: document.querySelector('#validationMessage'),
    demoButton: document.querySelector('#demoButton'),
    results: document.querySelector('#results'),
    resultOutput: document.querySelector('#resultOutput'),
    resultRecipeSummary: document.querySelector('#resultRecipeSummary'),
    heroStats: document.querySelector('#heroStats'),
    limitingResources: document.querySelector('#limitingResources'),
    factoryStages: document.querySelector('#factoryStages'),
    connectionChecklist: document.querySelector('#connectionChecklist'),
    technicalTable: document.querySelector('#technicalTable'),
    showRates: document.querySelector('#showRates'),
    docsFileInput: document.querySelector('#docsFileInput'),
    refreshDataButton: document.querySelector('#refreshDataButton')
  };

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function selectedRadio(name) {
    return document.querySelector(`input[name="${name}"]:checked`)?.value;
  }

  function recipeMode() {
    return selectedRadio('recipeMode') || 'standard';
  }

  function rateUnit() {
    return selectedRadio('rateUnit') || 'minute';
  }

  function rateMultiplierToPerMinute() {
    return rateUnit() === 'second' ? 60 : 1;
  }

  function getShardBudget() {
    if (selectedRadio('shardMode') === 'slugs') {
      return Math.max(0, Math.floor(Number(els.blueSlugs.value) || 0))
        + 2 * Math.max(0, Math.floor(Number(els.yellowSlugs.value) || 0))
        + 5 * Math.max(0, Math.floor(Number(els.purpleSlugs.value) || 0));
    }
    return Math.max(0, Math.floor(Number(els.powerShards.value) || 0));
  }

  function targetId() {
    return els.targetSelect.value || '';
  }

  function formatNumber(value, maxDigits = 3) {
    if (!Number.isFinite(value)) return '—';
    if (Math.abs(value) < 1e-9) return '0';
    return new Intl.NumberFormat('en-US', {
      maximumFractionDigits: maxDigits,
      minimumFractionDigits: 0
    }).format(value);
  }

  function itemUnit(item, perMinute = true) {
    const base = item?.fluid ? 'm³' : 'items';
    if (!perMinute) return base;
    return `${base}/${rateUnit() === 'second' ? 'sec' : 'min'}`;
  }

  function displayRate(perMinuteRate, item) {
    const value = rateUnit() === 'second' ? perMinuteRate / 60 : perMinuteRate;
    return `${formatNumber(value)} ${itemUnit(item)}`;
  }

  function itemName(itemId) {
    return state.model?.items.get(itemId)?.name || itemId;
  }

  function setDataStatus(message, kind = '') {
    els.dataBadge.textContent = message;
    els.dataBadge.className = `data-badge ${kind}`.trim();
  }

  async function fetchWithCache(url, forceRefresh = false) {
    if ('caches' in window) {
      const cache = await caches.open(CACHE_NAME);
      if (!forceRefresh) {
        const cached = await cache.match(url);
        if (cached) return cached.clone();
      }
      const response = await fetch(url, { cache: forceRefresh ? 'reload' : 'default' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      await cache.put(url, response.clone());
      return response;
    }
    const response = await fetch(url, { cache: forceRefresh ? 'reload' : 'default' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response;
  }

  async function loadRemoteDocs(forceRefresh = false) {
    setDataStatus('Loading current game data…');
    let lastError = null;
    for (const url of REMOTE_DOCS_URLS) {
      try {
        const response = await fetchWithCache(url, forceRefresh);
        const buffer = await response.arrayBuffer();
        const text = Core.decodeDocsBuffer(buffer);
        const raw = JSON.parse(text);
        const model = Core.parseDocsJson(raw, { includeSeasonal: true });
        applyModel(model, false);
        setDataStatus(SOURCE_VERSION, 'ready');
        return;
      } catch (error) {
        lastError = error;
        console.warn(`Could not load ${url}`, error);
      }
    }
    applyModel(Core.createDemoModel(), true);
    setDataStatus('Demo data only · upload Docs JSON', 'warning');
    els.validationMessage.textContent = `The current game-data mirror could not be loaded (${lastError?.message || 'unknown error'}). The reinforced-plate demo still works; load your Docs JSON for the complete game.`;
  }

  function applyModel(model, usingDemoData) {
    state.model = model;
    state.currentRateUnit = rateUnit();
    state.usingDemoData = usingDemoData;
    state.allTargets = model.targets.slice();
    state.filteredTargets = model.targets.slice();
    state.unlockedRecipes.clear();
    state.resourceValues.clear();
    state.lastResult = null;
    document.querySelector('input[name="recipeMode"][value="standard"]').checked = true;
    els.alternateBox.hidden = true;
    populateTargets();
    renderUnlockableList();
    els.calculateButton.disabled = false;
    els.itemSearch.disabled = false;
    els.targetSelect.disabled = false;
    els.results.hidden = true;
    if (model.targets.length) {
      const reinforced = model.targets.find(item => /reinforced iron plate/i.test(item.name));
      els.targetSelect.value = reinforced?.id || model.targets[0].id;
      updateResourceInputs();
    }
  }

  function populateTargets() {
    const current = els.targetSelect.value;
    els.targetSelect.innerHTML = state.filteredTargets.map(item => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join('');
    if (state.filteredTargets.some(item => item.id === current)) els.targetSelect.value = current;
    else if (state.filteredTargets.length) els.targetSelect.value = state.filteredTargets[0].id;
    else els.targetSelect.innerHTML = '<option value="">No matching automated product</option>';
  }

  function filterTargets() {
    const query = els.itemSearch.value.trim().toLowerCase();
    state.filteredTargets = !query
      ? state.allTargets.slice()
      : state.allTargets.filter(item => item.name.toLowerCase().includes(query));
    populateTargets();
    updateResourceInputs();
  }

  function unlockableRecipes() {
    return state.model ? state.model.recipes.filter(recipe => recipe.alternate || recipe.resourceConversion).sort((a, b) => a.name.localeCompare(b.name)) : [];
  }

  function renderUnlockableList() {
    const query = els.alternateSearch.value.trim().toLowerCase();
    const allRecipes = unlockableRecipes();
    const recipes = allRecipes.filter(recipe => {
      if (query) return recipe.name.toLowerCase().includes(query) || recipe.machineName.toLowerCase().includes(query);
      return state.relevantUnlockableIds.has(recipe.id);
    });
    if (!recipes.length) {
      els.alternateList.innerHTML = `<div class="empty-state">${query ? 'No unlockable recipes match this search.' : 'No special recipes are relevant to the selected product.'}</div>`;
      return;
    }
    els.alternateList.innerHTML = recipes.map(recipe => {
      const checked = state.unlockedRecipes.has(recipe.id) ? 'checked' : '';
      const relevant = state.relevantUnlockableIds.has(recipe.id) ? ' · relevant to current target' : '';
      const type = recipe.resourceConversion ? 'Resource conversion' : 'Alternate recipe';
      return `<label class="alternate-option">
        <input type="checkbox" data-unlock-id="${escapeHtml(recipe.id)}" ${checked}>
        <span><strong>${escapeHtml(recipe.name)}</strong><small>${escapeHtml(type)} · ${escapeHtml(recipe.machineName)}${escapeHtml(relevant)}</small></span>
      </label>`;
    }).join('');
  }

  function calculateRelevantUnlockables() {
    state.relevantUnlockableIds.clear();
    const selectedTarget = targetId();
    if (!state.model || !selectedTarget) return;
    const allAllowed = Core.getAllowedRecipeSet(state.model, 'all', new Set());
    const network = Core.buildRelevantNetwork(state.model, selectedTarget, allAllowed);
    for (const recipe of network.recipes) if (recipe.alternate || recipe.resourceConversion) state.relevantUnlockableIds.add(recipe.id);
  }

  function updateResourceInputs() {
    if (!state.model || !targetId()) {
      els.resourceInputs.className = 'resource-grid empty-state';
      els.resourceInputs.textContent = 'Choose a final product first.';
      return;
    }

    calculateRelevantUnlockables();
    renderUnlockableList();
    const allowed = Core.getAllowedRecipeSet(state.model, recipeMode(), state.unlockedRecipes);
    const network = Core.buildRelevantNetwork(state.model, targetId(), allowed);
    const resources = [...network.externalItems]
      .map(id => state.model.items.get(id) || { id, name: id, fluid: false })
      .sort(resourceSort);

    if (!resources.length) {
      els.resourceInputs.className = 'resource-grid empty-state';
      els.resourceInputs.textContent = 'This product chain has no external resource inputs under the enabled recipes.';
      return;
    }

    els.resourceInputs.className = 'resource-grid';
    els.resourceInputs.innerHTML = resources.map(item => {
      const stored = state.resourceValues.get(item.id) ?? 0;
      return `<article class="resource-card">
        <div><h3>${escapeHtml(item.name)}</h3><p>${item.naturalResource ? (item.fluid ? 'Extracted fluid or gas' : 'Mined resource node') : (item.fluid ? 'External fluid or gas' : 'External item input')}</p></div>
        <label><span>Available ${escapeHtml(itemUnit(item))}</span><input type="number" min="0" step="any" value="${escapeHtml(stored)}" data-resource-id="${escapeHtml(item.id)}"></label>
      </article>`;
    }).join('');
  }

  function resourceSort(a, b) {
    const priority = [
      'Iron Ore', 'Copper Ore', 'Limestone', 'Coal', 'Water', 'Crude Oil', 'Caterium Ore',
      'Raw Quartz', 'Sulfur', 'Bauxite', 'Uranium', 'Nitrogen Gas', 'SAM'
    ];
    const ai = priority.findIndex(name => a.name.includes(name));
    const bi = priority.findIndex(name => b.name.includes(name));
    if (ai !== -1 || bi !== -1) return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
    return a.name.localeCompare(b.name);
  }

  function collectSupplies(network) {
    const supplies = {};
    const factor = rateMultiplierToPerMinute();
    for (const itemId of network.externalItems) {
      const input = els.resourceInputs.querySelector(`[data-resource-id="${CSS.escape(itemId)}"]`);
      const entered = Math.max(0, Number(input?.value) || 0);
      state.resourceValues.set(itemId, entered);
      supplies[itemId] = entered * factor;
    }
    return supplies;
  }

  function validateInputs(network, supplies) {
    if (!network.recipes.length) return 'No enabled automated recipe can produce this target.';
    const positive = [...network.externalItems].some(id => (supplies[id] || 0) > 0);
    if (network.externalItems.size && !positive) return 'Enter at least one available resource rate above zero.';
    return '';
  }

  function calculate() {
    if (!state.model || !targetId()) return;
    els.validationMessage.textContent = '';
    const allowed = Core.getAllowedRecipeSet(state.model, recipeMode(), state.unlockedRecipes);
    const network = Core.buildRelevantNetwork(state.model, targetId(), allowed);
    const supplies = collectSupplies(network);
    const validation = validateInputs(network, supplies);
    if (validation) {
      els.validationMessage.textContent = validation;
      els.results.hidden = true;
      return;
    }

    els.calculateButton.disabled = true;
    els.calculateButton.textContent = 'Solving…';
    window.setTimeout(() => {
      try {
        const result = Core.solveProduction(state.model, targetId(), supplies, {
          recipeMode: recipeMode(),
          unlockedRecipes: state.unlockedRecipes
        });
        state.lastResult = result;
        renderResult(result, supplies);
      } catch (error) {
        console.error(error);
        els.validationMessage.textContent = `The solver could not complete this plan: ${error.message}`;
        els.results.hidden = true;
      } finally {
        els.calculateButton.disabled = false;
        els.calculateButton.textContent = 'Calculate optimal factory';
      }
    }, 20);
  }

  function renderResult(result, supplies) {
    if (result.status === 'zero-output') {
      els.validationMessage.textContent = 'The entered resource combination cannot produce this item with the enabled recipes.';
      els.results.hidden = true;
      return;
    }
    if (result.status !== 'optimal') {
      els.validationMessage.textContent = result.status === 'unbounded'
        ? 'The selected recipe graph appears mathematically unbounded. Try disabling unusual or modded recipes.'
        : 'No feasible production chain was found with the enabled recipes and resources.';
      els.results.hidden = true;
      return;
    }

    const shardBudget = getShardBudget();
    const displayPlan = Core.buildDisplayPlan(state.model, result, shardBudget, els.compactLayout.checked);
    const target = state.model.items.get(targetId());
    const usedRecipes = displayPlan.groups.length;
    const alternateCount = displayPlan.groups.filter(group => group.recipe.alternate).length;
    const conversionCount = displayPlan.groups.filter(group => group.recipe.resourceConversion).length;
    const specialParts = [];
    if (alternateCount) specialParts.push(`${alternateCount} alternate${alternateCount === 1 ? '' : 's'}`);
    if (conversionCount) specialParts.push(`${conversionCount} resource conversion${conversionCount === 1 ? '' : 's'}`);

    els.resultOutput.textContent = displayRate(result.maxOutput, target);
    els.resultRecipeSummary.textContent = `${usedRecipes} recipe group${usedRecipes === 1 ? '' : 's'} selected${specialParts.length ? `, including ${specialParts.join(' and ')}` : ''}.`;
    els.heroStats.innerHTML = [
      [displayPlan.totalMachines, 'Machines to place'],
      [displayPlan.totalShards, `Power Shards used of ${shardBudget}`],
      [displayPlan.groups.length, 'Machine groups'],
      [result.resourceUsage.filter(x => x.used > Core.EPS).length, 'External inputs used']
    ].map(([value, label]) => `<div class="stat-card"><strong>${escapeHtml(formatNumber(value, 0))}</strong><span>${escapeHtml(label)}</span></div>`).join('');

    renderLimitingResources(result.resourceUsage);
    renderFactoryStages(displayPlan, result);
    renderConnectionChecklist(displayPlan);
    renderTechnicalTable(displayPlan, result);
    els.results.hidden = false;
    els.results.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function renderLimitingResources(resourceUsage) {
    const used = resourceUsage.filter(resource => resource.used > Core.EPS || resource.available > Core.EPS);
    if (!used.length) {
      els.limitingResources.innerHTML = '<div class="empty-state">No external-resource limits were required.</div>';
      return;
    }
    const maxFraction = Math.max(...used.map(resource => resource.fraction));
    els.limitingResources.innerHTML = used.map(resource => {
      const item = state.model.items.get(resource.itemId);
      const fraction = Math.min(1, Math.max(0, resource.fraction));
      const isLimiting = resource.available > Core.EPS && maxFraction - resource.fraction < 1e-5 && resource.fraction > .99999;
      return `<article class="limit-card ${isLimiting ? 'limiting' : ''}">
        <h3>${escapeHtml(item?.name || resource.itemId)}${isLimiting ? ' · limiting' : ''}</h3>
        <p>${escapeHtml(displayRate(resource.used, item))} used of ${escapeHtml(displayRate(resource.available, item))}</p>
        <div class="bar"><span style="width:${Math.min(100, fraction * 100)}%"></span></div>
      </article>`;
    }).join('');
  }

  function renderFactoryStages(plan, result) {
    const stages = new Map();
    for (const usage of result.resourceUsage.filter(x => x.used > Core.EPS)) {
      if (!stages.has(0)) stages.set(0, []);
      stages.get(0).push({ type: 'raw', usage });
    }
    for (const group of plan.groups) {
      if (!stages.has(group.stage)) stages.set(group.stage, []);
      stages.get(group.stage).push({ type: 'machine', group });
    }
    if (plan.sinks.length) {
      const disposalStage = Math.max(0, ...plan.groups.map(group => group.stage)) + 1;
      stages.set(disposalStage, plan.sinks.map(sinkId => ({ type: 'sink', sinkId })));
    }

    els.factoryStages.innerHTML = [...stages.entries()].sort((a, b) => a[0] - b[0]).map(([stage, entries]) => {
      const containsSink = entries.some(entry => entry.type === 'sink');
      const title = stage === 0 ? 'Stage 0 · External inputs' : containsSink ? `Stage ${stage} · Byproduct disposal` : `Stage ${stage}`;
      const cards = entries.map(entry => {
        if (entry.type === 'raw') return rawResourceCard(entry.usage, plan);
        if (entry.type === 'sink') return sinkCard(entry.sinkId, plan);
        return machineGroupCard(entry.group, plan);
      }).join('');
      return `<section class="stage-block"><div class="stage-title">${escapeHtml(title)}</div><div class="machine-grid">${cards}</div></section>`;
    }).join('');
    els.factoryStages.classList.toggle('show-rates', els.showRates.checked);
  }

  function rawResourceCard(usage, plan) {
    const item = state.model.items.get(usage.itemId);
    const nodeId = `RAW:${usage.itemId}`;
    const outgoing = plan.outgoing.get(nodeId) || [];
    const connections = outgoing.map(edge => {
      const toGroup = plan.groups.find(group => group.recipe.id === edge.to);
      return `<span class="connection-chip">${escapeHtml(toGroup?.groupId || edge.to)} · ${escapeHtml(itemName(edge.itemId))}<span class="rate-text"> · ${escapeHtml(displayRate(edge.amount, state.model.items.get(edge.itemId)))}</span></span>`;
    }).join('') || '<span class="connection-chip">No connection</span>';
    return `<article class="machine-card raw-card">
      <div class="machine-header">
        <div><span class="group-id">INPUT</span><h3>${escapeHtml(item?.name || usage.itemId)}</h3><p>${escapeHtml(displayRate(usage.used, item))} required</p></div>
      </div>
      <div class="machine-body">
        <div class="instruction"><strong>Bring in:</strong> ${escapeHtml(displayRate(usage.used, item))}</div>
        <div class="connection-row"><strong>Send to</strong><div class="connection-chips">${connections}</div></div>
      </div>
    </article>`;
  }


  function sinkCard(sinkId, plan) {
    const itemId = sinkId.slice(5);
    const incoming = plan.incoming.get(sinkId) || [];
    const total = incoming.reduce((sum, edge) => sum + edge.amount, 0);
    const sources = connectionChips(incoming, plan, 'from');
    return `<article class="machine-card sink-card">
      <div class="machine-header">
        <div><span class="group-id">SINK</span><h3>${escapeHtml(itemName(itemId))} byproduct</h3><p>Keep the production line from backing up</p></div>
      </div>
      <div class="machine-body">
        <div class="instruction"><strong>Route this excess into an AWESOME Sink.</strong> Merge the listed source belts when practical, and use enough belt and Sink capacity for the total flow.</div>
        <div class="connection-row"><strong>Connect from</strong><div class="connection-chips">${sources || '<span class="connection-chip">No source connection</span>'}</div></div>
        <div class="connection-row rate-text"><strong>Total disposal flow</strong><div class="connection-chips"><span class="connection-chip">${escapeHtml(displayRate(total, state.model.items.get(itemId)))}</span></div></div>
      </div>
    </article>`;
  }

  function machineGroupCard(group, plan) {
    const incoming = plan.incoming.get(group.recipe.id) || [];
    const outgoing = plan.outgoing.get(group.recipe.id) || [];
    const config = group.configuration.map(segment => {
      const range = segment.count === group.machines
        ? `All ${group.machines} machine${group.machines === 1 ? '' : 's'}`
        : segment.start === segment.end ? `Machine ${segment.start}` : `Machines ${segment.start}–${segment.end}`;
      return `<div class="config-line"><span>${escapeHtml(range)}</span><strong>${segment.shards} shard${segment.shards === 1 ? '' : 's'} each · ${escapeHtml(formatNumber(segment.clock * 100, 2))}%</strong></div>`;
    }).join('');

    const incomingChips = connectionChips(incoming, plan, 'from');
    const outgoingChips = connectionChips(outgoing, plan, 'to');
    const excess = plan.excess.filter(entry => entry.from === group.recipe.id);
    const excessChips = excess.map(entry => `<span class="connection-chip">Excess ${escapeHtml(itemName(entry.itemId))}<span class="rate-text"> · ${escapeHtml(displayRate(entry.amount, state.model.items.get(entry.itemId)))}</span></span>`).join('');

    return `<article class="machine-card ${group.loop ? 'loop-card' : ''}">
      <div class="machine-header">
        <div>
          <span class="group-id">${escapeHtml(group.groupId)}</span>
          <h3>${escapeHtml(group.recipe.name)}</h3>
          <p>${escapeHtml(group.recipe.machineName)}</p>
        </div>
        <div class="badges">${group.recipe.alternate ? '<span class="badge alt">Alternate</span>' : ''}${group.recipe.resourceConversion ? '<span class="badge alt">Resource conversion</span>' : ''}${group.loop ? '<span class="badge loop">Recycling loop</span>' : ''}</div>
      </div>
      <div class="machine-body">
        <div class="instruction"><strong>Place ${group.machines} ${escapeHtml(pluralize(group.recipe.machineName, group.machines))}.</strong> Select the <strong>${escapeHtml(group.recipe.name)}</strong> recipe in every machine.</div>
        <div class="machine-config">${config}</div>
        <div class="connection-section">
          <div class="connection-row"><strong>Connect from</strong><div class="connection-chips">${incomingChips || '<span class="connection-chip">No input connection</span>'}</div></div>
          <div class="connection-row"><strong>Send to</strong><div class="connection-chips">${outgoingChips || '<span class="connection-chip">Final or excess output</span>'}${excessChips}</div></div>
        </div>
      </div>
    </article>`;
  }

  function pluralize(machineName, count) {
    if (count === 1) return machineName;
    if (/y$/i.test(machineName)) return `${machineName.slice(0, -1)}ies`;
    if (/s$/i.test(machineName)) return `${machineName} units`;
    return `${machineName}s`;
  }

  function connectionChips(edges, plan, direction) {
    const grouped = new Map();
    for (const edge of edges) {
      const other = direction === 'from' ? edge.from : edge.to;
      const key = `${other}|${edge.itemId}`;
      if (!grouped.has(key)) grouped.set(key, { other, itemId: edge.itemId, amount: 0 });
      grouped.get(key).amount += edge.amount;
    }
    return [...grouped.values()].map(connection => {
      let label;
      if (connection.other === 'FINAL_OUTPUT') label = 'FINAL';
      else if (connection.other.startsWith('RAW:')) label = `INPUT · ${itemName(connection.itemId)}`;
      else if (connection.other.startsWith('SINK:')) label = `SINK · ${itemName(connection.itemId)}`;
      else label = plan.groupIdByNode.get(connection.other) || connection.other;
      return `<span class="connection-chip">${escapeHtml(label)} · ${escapeHtml(itemName(connection.itemId))}<span class="rate-text"> · ${escapeHtml(displayRate(connection.amount, state.model.items.get(connection.itemId)))}</span></span>`;
    }).join('');
  }

  function renderConnectionChecklist(plan) {
    const grouped = new Map();
    for (const edge of plan.edges) {
      const key = `${edge.from}|${edge.to}`;
      if (!grouped.has(key)) grouped.set(key, { from: edge.from, to: edge.to, items: new Map() });
      const itemMap = grouped.get(key).items;
      itemMap.set(edge.itemId, (itemMap.get(edge.itemId) || 0) + edge.amount);
    }

    const entries = [...grouped.values()].sort((a, b) => nodeSortKey(a.from, plan).localeCompare(nodeSortKey(b.from, plan)) || nodeSortKey(a.to, plan).localeCompare(nodeSortKey(b.to, plan)));
    els.connectionChecklist.innerHTML = entries.map(connection => {
      const from = readableNode(connection.from, plan);
      const to = readableNode(connection.to, plan);
      const items = [...connection.items.entries()].map(([itemId, amount]) => `${escapeHtml(itemName(itemId))}<span class="rate-text"> (${escapeHtml(displayRate(amount, state.model.items.get(itemId)))})</span>`).join(' + ');
      return `<li><strong>${escapeHtml(from)}</strong> <span class="connection-arrow">→</span> <strong>${escapeHtml(to)}</strong>: ${items}</li>`;
    }).join('');
    els.connectionChecklist.classList.toggle('show-rates', els.showRates.checked);
  }

  function nodeSortKey(nodeId, plan) {
    if (nodeId.startsWith('RAW:')) return `0-${itemName(nodeId.slice(4))}`;
    if (nodeId.startsWith('SINK:')) return `8-sink-${itemName(nodeId.slice(5))}`;
    if (nodeId === 'FINAL_OUTPUT') return '9-final';
    const group = plan.groups.find(entry => entry.recipe.id === nodeId);
    return `${group?.stage || 5}-${group?.groupId || nodeId}`;
  }

  function readableNode(nodeId, plan) {
    if (nodeId.startsWith('RAW:')) return `INPUT · ${itemName(nodeId.slice(4))}`;
    if (nodeId.startsWith('SINK:')) return `AWESOME SINK · ${itemName(nodeId.slice(5))}`;
    if (nodeId === 'FINAL_OUTPUT') return 'FINAL OUTPUT';
    const group = plan.groups.find(entry => entry.recipe.id === nodeId);
    return group ? `${group.groupId} · ${group.recipe.name}` : nodeId;
  }

  function renderTechnicalTable(plan, result) {
    const rows = plan.groups.map(group => {
      const inputs = group.recipe.inputs.map(part => `${itemName(part.item)} ${displayRate(part.rate * group.required, state.model.items.get(part.item))}`).join(', ');
      const outputs = group.recipe.outputs.map(part => `${itemName(part.item)} ${displayRate(part.rate * group.required, state.model.items.get(part.item))}`).join(', ');
      return `<tr>
        <td>${escapeHtml(group.groupId)}</td>
        <td>${escapeHtml(group.recipe.name)}</td>
        <td>${escapeHtml(group.recipe.machineName)}</td>
        <td>${escapeHtml(formatNumber(group.required, 4))}</td>
        <td>${escapeHtml(formatNumber(group.machines, 0))}</td>
        <td>${escapeHtml(formatNumber(group.shards, 0))}</td>
        <td>${escapeHtml(inputs)}</td>
        <td>${escapeHtml(outputs)}</td>
      </tr>`;
    }).join('');
    els.technicalTable.innerHTML = `<table>
      <thead><tr><th>Group</th><th>Recipe</th><th>Machine</th><th>100% machine equivalents</th><th>Placed</th><th>Shards</th><th>Total input rate</th><th>Total output rate</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
  }

  function loadDemo() {
    // The demo must always use the small built-in recipe set. Using the full
    // game model here can expose late-game matter-conversion routes (and SAM)
    // that are valid in the game but irrelevant to the introductory example.
    applyModel(Core.createDemoModel(), true);
    setDataStatus('Built-in reinforced-plate demo', 'warning');
    const demoTarget = state.model.targets.find(item => /reinforced iron plate/i.test(item.name));
    els.itemSearch.value = '';
    state.filteredTargets = state.allTargets.slice();
    populateTargets();
    els.targetSelect.value = demoTarget.id;
    document.querySelector('input[name="recipeMode"][value="standard"]').checked = true;
    document.querySelector('input[name="rateUnit"][value="minute"]').checked = true;
    state.currentRateUnit = 'minute';
    state.resourceValues.clear();
    els.powerShards.value = '12';
    document.querySelector('input[name="shardMode"][value="shards"]').checked = true;
    els.compactLayout.checked = true;
    updateShardModeVisibility();
    updateResourceInputs();
    const ironInput = [...els.resourceInputs.querySelectorAll('[data-resource-id]')].find(input => /iron.?ore/i.test(itemName(input.dataset.resourceId)));
    if (ironInput) ironInput.value = '180';
    calculate();
  }

  function handleRateUnitChange() {
    const nextUnit = rateUnit();
    const previousUnit = state.currentRateUnit;
    for (const input of els.resourceInputs.querySelectorAll('[data-resource-id]')) {
      state.resourceValues.set(input.dataset.resourceId, Math.max(0, Number(input.value) || 0));
    }
    if (nextUnit !== previousUnit) {
      const factor = previousUnit === 'minute' && nextUnit === 'second' ? 1 / 60 : 60;
      for (const [itemId, value] of state.resourceValues.entries()) state.resourceValues.set(itemId, value * factor);
      state.currentRateUnit = nextUnit;
    }
    updateResourceInputs();
  }

  function updateShardModeVisibility() {
    const slugs = selectedRadio('shardMode') === 'slugs';
    els.slugFields.hidden = !slugs;
    els.directShardField.hidden = slugs;
  }

  async function loadFile(file) {
    if (!file) return;
    try {
      setDataStatus('Parsing uploaded game data…');
      const buffer = await file.arrayBuffer();
      const text = Core.decodeDocsBuffer(buffer);
      const raw = JSON.parse(text);
      const model = Core.parseDocsJson(raw, { includeSeasonal: true });
      applyModel(model, false);
      setDataStatus(`Uploaded data · ${model.recipes.length} recipes`, 'ready');
      els.validationMessage.textContent = '';
    } catch (error) {
      console.error(error);
      setDataStatus('Uploaded file could not be parsed', 'error');
      els.validationMessage.textContent = `Could not parse that Docs file: ${error.message}`;
    }
  }

  function bindEvents() {
    els.itemSearch.addEventListener('input', filterTargets);
    els.targetSelect.addEventListener('change', updateResourceInputs);
    els.recipeModeControl.addEventListener('change', event => {
      const mode = recipeMode();
      els.alternateBox.hidden = mode !== 'unlocked';
      updateResourceInputs();
    });
    document.querySelector('#unitControl').addEventListener('change', handleRateUnitChange);
    els.alternateSearch.addEventListener('input', renderUnlockableList);
    els.alternateList.addEventListener('change', event => {
      const checkbox = event.target.closest('[data-unlock-id]');
      if (!checkbox) return;
      if (checkbox.checked) state.unlockedRecipes.add(checkbox.dataset.unlockId);
      else state.unlockedRecipes.delete(checkbox.dataset.unlockId);
      updateResourceInputs();
    });
    els.selectRelevantAlternates.addEventListener('click', () => {
      for (const id of state.relevantUnlockableIds) state.unlockedRecipes.add(id);
      renderUnlockableList();
      updateResourceInputs();
    });
    els.clearAlternates.addEventListener('click', () => {
      state.unlockedRecipes.clear();
      renderUnlockableList();
      updateResourceInputs();
    });
    els.resourceInputs.addEventListener('input', event => {
      const input = event.target.closest('[data-resource-id]');
      if (input) state.resourceValues.set(input.dataset.resourceId, Math.max(0, Number(input.value) || 0));
    });
    els.shardModeControl.addEventListener('change', updateShardModeVisibility);
    els.calculateButton.addEventListener('click', calculate);
    els.demoButton.addEventListener('click', loadDemo);
    els.showRates.addEventListener('change', () => {
      els.factoryStages.classList.toggle('show-rates', els.showRates.checked);
      els.connectionChecklist.classList.toggle('show-rates', els.showRates.checked);
    });
    els.docsFileInput.addEventListener('change', () => loadFile(els.docsFileInput.files?.[0]));
    els.refreshDataButton.addEventListener('click', async () => {
      if ('caches' in window) await caches.delete(CACHE_NAME);
      await loadRemoteDocs(true);
    });
  }

  bindEvents();
  updateShardModeVisibility();
  if (new URLSearchParams(window.location.search).get('demo') === '1') {
    applyModel(Core.createDemoModel(), true);
    setDataStatus('Built-in reinforced-plate demo', 'warning');
  } else {
    loadRemoteDocs(false);
  }
})();
