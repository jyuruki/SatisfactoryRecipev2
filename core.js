(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SatisfactoryCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const EPS = 1e-8;
  const INF = 1e100;
  const ITEM_NATIVE_CLASSES = new Set([
    'FGItemDescriptor',
    'FGItemDescriptorBiomass',
    'FGItemDescriptorNuclearFuel',
    'FGItemDescriptorPowerBoosterFuel',
    'FGResourceDescriptor',
    'FGEquipmentDescriptor',
    'FGConsumableDescriptor',
    'FGPowerShardDescriptor',
    'FGAmmoTypeProjectile',
    'FGAmmoTypeInstantHit',
    'FGAmmoTypeSpreadshot'
  ]);

  function safeNumber(value, fallback = 0) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }

  function extractNativeClass(value) {
    const match = String(value || '').match(/FactoryGame\.([A-Za-z0-9_]+)'?$/);
    return match ? match[1] : null;
  }

  function extractClassName(value) {
    const clean = String(value || '').trim().replace(/^"|"$/g, '');
    const match = clean.match(/\.([A-Za-z0-9_]+)'?$/);
    return match ? match[1] : null;
  }

  function splitParenthesizedList(value) {
    const text = String(value || '').trim();
    if (!text) return [];
    const body = text.startsWith('(') && text.endsWith(')') ? text.slice(1, -1) : text;
    if (!body) return [];
    return body.split(',').map(token => token.trim()).filter(Boolean);
  }

  function parseClassList(value) {
    return splitParenthesizedList(value).map(extractClassName).filter(Boolean);
  }

  function parseItemAmounts(value) {
    const result = [];
    const text = String(value || '');
    const regex = /\(ItemClass=([^,]+),Amount=([-+0-9.eE]+)\)/g;
    let match;
    while ((match = regex.exec(text)) !== null) {
      const item = extractClassName(match[1]);
      const amount = safeNumber(match[2]);
      if (item && amount > 0) result.push({ item, amount });
    }
    return result;
  }

  function isFluidForm(form) {
    return /LIQUID|GAS/i.test(String(form || ''));
  }

  function isSeasonalName(name, className) {
    return /FICSMAS|XMAS|Christmas|Snowball/i.test(`${name || ''} ${className || ''}`);
  }

  function detectAlternate(entry) {
    return /alternate\s*:/i.test(entry.mDisplayName || '') || /alternate/i.test(entry.ClassName || '') || /_Alt_/i.test(entry.ClassName || '');
  }

  function decodeDocsBuffer(buffer) {
    const bytes = new Uint8Array(buffer);
    let encoding = 'utf-8';
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le';
    else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be';
    else {
      let zeroOdd = 0;
      let zeroEven = 0;
      const sample = Math.min(bytes.length, 2000);
      for (let i = 0; i < sample; i += 1) {
        if (bytes[i] === 0) {
          if (i % 2 === 0) zeroEven += 1;
          else zeroOdd += 1;
        }
      }
      if (zeroOdd > sample * 0.15) encoding = 'utf-16le';
      else if (zeroEven > sample * 0.15) encoding = 'utf-16be';
    }
    const decoder = new TextDecoder(encoding);
    return decoder.decode(buffer).replace(/^\uFEFF/, '');
  }

  function parseDocsJson(raw, options = {}) {
    const includeSeasonal = Boolean(options.includeSeasonal);
    if (!Array.isArray(raw)) throw new Error('The Docs file did not contain the expected top-level array.');

    const nativeMap = new Map();
    const classMap = new Map();
    for (const section of raw) {
      const nativeClass = extractNativeClass(section.NativeClass);
      if (!nativeClass || !Array.isArray(section.Classes)) continue;
      if (!nativeMap.has(nativeClass)) nativeMap.set(nativeClass, []);
      for (const entry of section.Classes) {
        if (!entry || !entry.ClassName) continue;
        if (!classMap.has(entry.ClassName)) classMap.set(entry.ClassName, entry);
        nativeMap.get(nativeClass).push(entry);
      }
    }

    const items = new Map();
    for (const [nativeClass, entries] of nativeMap.entries()) {
      if (!ITEM_NATIVE_CLASSES.has(nativeClass)) continue;
      for (const entry of entries) {
        const displayName = String(entry.mDisplayName || '').trim();
        const form = String(entry.mForm || 'RF_SOLID');
        if (!displayName || form === 'RF_INVALID') continue;
        items.set(entry.ClassName, {
          id: entry.ClassName,
          name: displayName,
          form,
          fluid: isFluidForm(form),
          seasonal: isSeasonalName(displayName, entry.ClassName),
          naturalResource: nativeClass === 'FGResourceDescriptor',
          sinkPoints: Math.max(0, safeNumber(entry.mResourceSinkPoints, 0))
        });
      }
    }

    const machines = new Map();
    const manufacturerEntries = [
      ...(nativeMap.get('FGBuildableManufacturer') || []),
      ...(nativeMap.get('FGBuildableManufacturerVariablePower') || [])
    ];
    for (const entry of manufacturerEntries) {
      const name = String(entry.mDisplayName || '').trim();
      if (!name) continue;
      machines.set(entry.ClassName, {
        id: entry.ClassName,
        name,
        minClock: Math.max(0.01, safeNumber(entry.mMinPotential, 0.01)),
        maxClock: 2.5,
        canOverclock: String(entry.mCanChangePotential || 'True') === 'True'
      });
    }

    const recipes = [];
    for (const entry of nativeMap.get('FGRecipe') || []) {
      const displayName = String(entry.mDisplayName || '').trim();
      const duration = safeNumber(entry.mManufactoringDuration);
      if (!displayName || duration <= 0) continue;
      const producedIn = parseClassList(entry.mProducedIn);
      const machineId = producedIn.find(id => machines.has(id));
      if (!machineId) continue;

      const seasonal = isSeasonalName(displayName, entry.ClassName);
      if (seasonal && !includeSeasonal) continue;

      const rateFactor = 60 / duration;
      const normalize = pair => {
        const item = items.get(pair.item);
        const unitScale = item && item.fluid ? 1000 : 1;
        return { item: pair.item, rate: pair.amount * rateFactor / unitScale };
      };
      const inputs = parseItemAmounts(entry.mIngredients).map(normalize).filter(x => x.rate > EPS);
      const outputs = parseItemAmounts(entry.mProduct).map(normalize).filter(x => x.rate > EPS);
      if (!outputs.length) continue;
      for (const part of [...inputs, ...outputs]) {
        if (!items.has(part.item)) {
          const unknownEntry = classMap.get(part.item);
          items.set(part.item, {
            id: part.item,
            name: String(unknownEntry?.mDisplayName || part.item).replace(/^Desc_|_C$/g, ''),
            form: String(unknownEntry?.mForm || 'RF_SOLID'),
            fluid: isFluidForm(unknownEntry?.mForm),
            seasonal: isSeasonalName(unknownEntry?.mDisplayName, part.item),
            naturalResource: false,
            sinkPoints: Math.max(0, safeNumber(unknownEntry?.mResourceSinkPoints, 0))
          });
        }
      }
      recipes.push({
        id: entry.ClassName,
        name: displayName,
        machineId,
        machineName: machines.get(machineId).name,
        duration,
        inputs,
        outputs,
        alternate: detectAlternate(entry),
        resourceConversion: outputs.some(part => items.get(part.item)?.naturalResource) && inputs.length > 0,
        seasonal
      });
    }

    const recipesByOutput = new Map();
    const recipesByInput = new Map();
    for (const recipe of recipes) {
      for (const output of recipe.outputs) {
        if (!recipesByOutput.has(output.item)) recipesByOutput.set(output.item, []);
        recipesByOutput.get(output.item).push(recipe);
      }
      for (const input of recipe.inputs) {
        if (!recipesByInput.has(input.item)) recipesByInput.set(input.item, []);
        recipesByInput.get(input.item).push(recipe);
      }
    }

    const targets = [...recipesByOutput.keys()]
      .filter(id => items.has(id))
      .map(id => items.get(id))
      .filter(item => includeSeasonal || !item.seasonal)
      .sort((a, b) => a.name.localeCompare(b.name));

    if (!targets.length || !recipes.length) throw new Error('No automated recipes could be parsed from this Docs file.');

    return {
      items,
      machines,
      recipes,
      recipesByOutput,
      recipesByInput,
      targets,
      source: 'docs-json'
    };
  }

  function getAllowedRecipeSet(model, mode, unlockedRecipes) {
    const unlocked = unlockedRecipes instanceof Set ? unlockedRecipes : new Set(unlockedRecipes || []);
    const allowed = new Set();
    for (const recipe of model.recipes) {
      const requiresUnlockSelection = Boolean(recipe.alternate || recipe.resourceConversion);
      if (!requiresUnlockSelection || mode === 'all' || (mode === 'unlocked' && unlocked.has(recipe.id))) {
        allowed.add(recipe.id);
      }
    }
    return allowed;
  }

  function buildRelevantNetwork(model, targetId, allowedRecipeIds) {
    const allowed = allowedRecipeIds instanceof Set ? allowedRecipeIds : new Set(allowedRecipeIds || []);
    const relevantRecipes = new Map();
    const relevantItems = new Set([targetId]);
    const queue = [targetId];
    const visitedItems = new Set();

    while (queue.length) {
      const itemId = queue.shift();
      if (visitedItems.has(itemId)) continue;
      visitedItems.add(itemId);
      const producers = (model.recipesByOutput.get(itemId) || []).filter(recipe => allowed.has(recipe.id));
      for (const recipe of producers) {
        if (!relevantRecipes.has(recipe.id)) relevantRecipes.set(recipe.id, recipe);
        for (const input of recipe.inputs) {
          relevantItems.add(input.item);
          if (!visitedItems.has(input.item)) queue.push(input.item);
        }
        for (const output of recipe.outputs) relevantItems.add(output.item);
      }
    }

    const externalItems = new Set();
    for (const itemId of relevantItems) {
      const hasProducer = [...relevantRecipes.values()].some(recipe => recipe.outputs.some(output => output.item === itemId));
      if (!hasProducer && itemId !== targetId) externalItems.add(itemId);
    }

    return {
      model,
      targetId,
      recipes: [...relevantRecipes.values()],
      relevantItems,
      externalItems
    };
  }

  class LPSolver {
    constructor(A, b, c) {
      this.m = b.length;
      this.n = c.length;
      this.B = new Array(this.m);
      this.N = new Array(this.n + 1);
      this.D = Array.from({ length: this.m + 2 }, () => new Array(this.n + 2).fill(0));

      for (let i = 0; i < this.m; i += 1) {
        for (let j = 0; j < this.n; j += 1) this.D[i][j] = A[i][j];
      }
      for (let i = 0; i < this.m; i += 1) {
        this.B[i] = this.n + i;
        this.D[i][this.n] = -1;
        this.D[i][this.n + 1] = b[i];
      }
      for (let j = 0; j < this.n; j += 1) {
        this.N[j] = j;
        this.D[this.m][j] = -c[j];
      }
      this.N[this.n] = -1;
      this.D[this.m + 1][this.n] = 1;
    }

    pivot(r, s) {
      const inv = 1 / this.D[r][s];
      for (let i = 0; i < this.m + 2; i += 1) {
        if (i === r) continue;
        for (let j = 0; j < this.n + 2; j += 1) {
          if (j === s) continue;
          this.D[i][j] -= this.D[r][j] * this.D[i][s] * inv;
        }
      }
      for (let j = 0; j < this.n + 2; j += 1) {
        if (j !== s) this.D[r][j] *= inv;
      }
      for (let i = 0; i < this.m + 2; i += 1) {
        if (i !== r) this.D[i][s] *= -inv;
      }
      this.D[r][s] = inv;
      [this.B[r], this.N[s]] = [this.N[s], this.B[r]];
    }

    simplex(phase) {
      const objectiveRow = phase === 1 ? this.m + 1 : this.m;
      while (true) {
        let s = -1;
        for (let j = 0; j <= this.n; j += 1) {
          if (phase === 2 && this.N[j] === -1) continue;
          if (s === -1 || this.D[objectiveRow][j] < this.D[objectiveRow][s] - EPS ||
              (Math.abs(this.D[objectiveRow][j] - this.D[objectiveRow][s]) <= EPS && this.N[j] < this.N[s])) s = j;
        }
        if (s === -1 || this.D[objectiveRow][s] >= -EPS) return true;

        let r = -1;
        for (let i = 0; i < this.m; i += 1) {
          if (this.D[i][s] <= EPS) continue;
          const ratio = this.D[i][this.n + 1] / this.D[i][s];
          if (r === -1) r = i;
          else {
            const best = this.D[r][this.n + 1] / this.D[r][s];
            if (ratio < best - EPS || (Math.abs(ratio - best) <= EPS && this.B[i] < this.B[r])) r = i;
          }
        }
        if (r === -1) return false;
        this.pivot(r, s);
      }
    }

    solve() {
      if (this.n === 0) return { status: 'optimal', value: 0, solution: [] };
      let r = 0;
      for (let i = 1; i < this.m; i += 1) {
        if (this.D[i][this.n + 1] < this.D[r][this.n + 1]) r = i;
      }
      if (this.m > 0 && this.D[r][this.n + 1] < -EPS) {
        this.pivot(r, this.n);
        if (!this.simplex(1) || this.D[this.m + 1][this.n + 1] < -EPS) return { status: 'infeasible' };
        if (Math.abs(this.D[this.m + 1][this.n + 1]) > EPS) return { status: 'infeasible' };
        const artificialRow = this.B.findIndex(value => value === -1);
        if (artificialRow !== -1) {
          let s = 0;
          for (let j = 1; j <= this.n; j += 1) {
            if (this.D[artificialRow][j] < this.D[artificialRow][s] - EPS ||
                (Math.abs(this.D[artificialRow][j] - this.D[artificialRow][s]) <= EPS && this.N[j] < this.N[s])) s = j;
          }
          this.pivot(artificialRow, s);
        }
      }
      if (!this.simplex(2)) return { status: 'unbounded' };
      const solution = new Array(this.n).fill(0);
      for (let i = 0; i < this.m; i += 1) {
        if (this.B[i] < this.n) solution[this.B[i]] = this.D[i][this.n + 1];
      }
      return { status: 'optimal', value: this.D[this.m][this.n + 1], solution };
    }
  }

  function aggregateRates(recipe, direction) {
    const map = new Map();
    for (const part of recipe[direction]) map.set(part.item, (map.get(part.item) || 0) + part.rate);
    return map;
  }

  function buildLP(network, supplies, extraConstraints = [], objectiveKind = 'target') {
    const recipes = network.recipes;
    const recipeInputs = recipes.map(recipe => aggregateRates(recipe, 'inputs'));
    const recipeOutputs = recipes.map(recipe => aggregateRates(recipe, 'outputs'));
    const itemIds = [...network.relevantItems].filter(id => id !== network.targetId);
    const A = [];
    const b = [];

    for (const itemId of itemIds) {
      const row = recipes.map((recipe, index) => (recipeInputs[index].get(itemId) || 0) - (recipeOutputs[index].get(itemId) || 0));
      const isExternal = network.externalItems.has(itemId);
      A.push(row);
      b.push(isExternal ? Math.max(0, safeNumber(supplies[itemId])) : 0);
      const item = network.model?.items.get(itemId);
      const directlySinkable = item && !item.fluid && item.sinkPoints > 0;
      if (!isExternal && !directlySinkable) {
        A.push(row.map(value => -value));
        b.push(0);
      }
    }
    for (const constraint of extraConstraints) {
      A.push(constraint.row.slice());
      b.push(constraint.bound);
    }

    let c;
    if (objectiveKind === 'machines') c = recipes.map(() => -1);
    else {
      c = recipes.map((recipe, index) => (recipeOutputs[index].get(network.targetId) || 0) - (recipeInputs[index].get(network.targetId) || 0));
    }
    return { A, b, c, recipeInputs, recipeOutputs };
  }

  function netTargetVector(network) {
    return network.recipes.map(recipe => {
      const output = recipe.outputs.filter(x => x.item === network.targetId).reduce((sum, x) => sum + x.rate, 0);
      const input = recipe.inputs.filter(x => x.item === network.targetId).reduce((sum, x) => sum + x.rate, 0);
      return output - input;
    });
  }

  function calculateResourceUsage(network, machineEquivalents, supplies) {
    const usage = [];
    for (const itemId of network.externalItems) {
      let consumed = 0;
      let produced = 0;
      network.recipes.forEach((recipe, index) => {
        const q = machineEquivalents[index] || 0;
        for (const input of recipe.inputs) if (input.item === itemId) consumed += input.rate * q;
        for (const output of recipe.outputs) if (output.item === itemId) produced += output.rate * q;
      });
      const used = Math.max(0, consumed - produced);
      const available = Math.max(0, safeNumber(supplies[itemId]));
      usage.push({ itemId, used, available, fraction: available > EPS ? used / available : 0 });
    }
    return usage.sort((a, b) => b.fraction - a.fraction);
  }

  function solveProduction(model, targetId, supplies, options = {}) {
    const unlockedRecipes = options.unlockedRecipes || options.unlockedAlternates || new Set();
    const allowedRecipeIds = getAllowedRecipeSet(model, options.recipeMode || 'standard', unlockedRecipes);
    const network = buildRelevantNetwork(model, targetId, allowedRecipeIds);
    if (!network.recipes.length) return { status: 'no-recipes', network };

    const primaryLP = buildLP(network, supplies, [], 'target');
    const primary = new LPSolver(primaryLP.A, primaryLP.b, primaryLP.c).solve();
    if (primary.status !== 'optimal') return { status: primary.status, network };
    const maxOutput = Math.max(0, primary.value);
    if (maxOutput <= EPS) {
      return {
        status: 'zero-output',
        network,
        maxOutput: 0,
        machineEquivalents: primary.solution,
        resourceUsage: calculateResourceUsage(network, primary.solution, supplies)
      };
    }

    const targetVector = netTargetVector(network);
    const lowerBound = maxOutput * (1 - 1e-7);
    const secondaryConstraint = { row: targetVector.map(value => -value), bound: -lowerBound };
    const secondaryLP = buildLP(network, supplies, [secondaryConstraint], 'machines');
    const secondary = new LPSolver(secondaryLP.A, secondaryLP.b, secondaryLP.c).solve();
    const machineEquivalents = secondary.status === 'optimal' ? secondary.solution : primary.solution;
    const actualOutput = machineEquivalents.reduce((sum, value, index) => sum + value * targetVector[index], 0);
    const resourceUsage = calculateResourceUsage(network, machineEquivalents, supplies);

    return {
      status: 'optimal',
      network,
      maxOutput: Math.max(0, actualOutput),
      theoreticalMaxOutput: maxOutput,
      machineEquivalents,
      resourceUsage,
      allowedRecipeIds
    };
  }

  function machineOptions(required, canOverclock = true) {
    if (required <= EPS) return [];
    const maxClock = canOverclock ? 2.5 : 1;
    const minMachines = Math.max(1, Math.ceil(required / maxClock - EPS));
    const maxMachines = Math.max(1, Math.ceil(required - EPS));
    const options = [];
    for (let machines = minMachines; machines <= maxMachines; machines += 1) {
      const extra = Math.max(0, required - machines);
      const shards = canOverclock ? Math.max(0, Math.ceil(extra / 0.5 - EPS)) : 0;
      if (shards <= 3 * machines && required <= machines * maxClock + EPS) options.push({ machines, shards });
    }
    return options;
  }

  function planMachineCounts(groups, shardBudget, compact = true) {
    const normalizedBudget = Math.max(0, Math.floor(safeNumber(shardBudget)));
    if (!compact || normalizedBudget === 0) {
      return groups.map(group => {
        const option = machineOptions(group.required, false)[0] || { machines: Math.max(1, Math.ceil(group.required - EPS)), shards: 0 };
        return { ...group, ...option };
      });
    }

    let states = new Map([[0, { machines: 0, choices: [] }]]);
    for (const group of groups) {
      const options = machineOptions(group.required, group.canOverclock !== false);
      const next = new Map();
      for (const [usedShards, state] of states.entries()) {
        for (const option of options) {
          const totalShards = usedShards + option.shards;
          if (totalShards > normalizedBudget) continue;
          const candidate = {
            machines: state.machines + option.machines,
            choices: [...state.choices, option]
          };
          const existing = next.get(totalShards);
          if (!existing || candidate.machines < existing.machines) next.set(totalShards, candidate);
        }
      }
      if (!next.size) {
        const fallback = machineOptions(group.required, false)[0] || { machines: Math.max(1, Math.ceil(group.required - EPS)), shards: 0 };
        for (const [usedShards, state] of states.entries()) {
          next.set(usedShards, { machines: state.machines + fallback.machines, choices: [...state.choices, fallback] });
        }
      }
      states = next;
    }

    let bestShards = null;
    let best = null;
    for (const [usedShards, state] of states.entries()) {
      if (!best || state.machines < best.machines || (state.machines === best.machines && usedShards < bestShards)) {
        best = state;
        bestShards = usedShards;
      }
    }
    return groups.map((group, index) => ({ ...group, ...best.choices[index] }));
  }

  function distributeShards(machineCount, shardCount) {
    const shards = new Array(machineCount).fill(0);
    for (let placed = 0; placed < shardCount; placed += 1) {
      let best = -1;
      for (let i = 0; i < machineCount; i += 1) {
        if (shards[i] >= 3) continue;
        if (best === -1 || shards[i] < shards[best]) best = i;
      }
      if (best === -1) break;
      shards[best] += 1;
    }
    return shards.sort((a, b) => b - a);
  }

  function distributeClocks(required, shardCounts) {
    const capacities = shardCounts.map(shards => 1 + 0.5 * shards);
    if (required <= EPS) return capacities.map(() => 0);
    let low = 0;
    let high = Math.max(...capacities);
    for (let iteration = 0; iteration < 100; iteration += 1) {
      const mid = (low + high) / 2;
      const total = capacities.reduce((sum, capacity) => sum + Math.min(capacity, mid), 0);
      if (total < required) low = mid;
      else high = mid;
    }
    return capacities.map(capacity => Math.max(0.01, Math.min(capacity, high)));
  }

  function compressMachineConfiguration(machineCount, shardCount, required) {
    const shards = distributeShards(machineCount, shardCount);
    const clocks = distributeClocks(required, shards);
    const groups = [];
    for (let i = 0; i < machineCount; i += 1) {
      const key = `${shards[i]}|${clocks[i].toFixed(5)}`;
      const last = groups[groups.length - 1];
      if (last && last.key === key) last.count += 1;
      else groups.push({ key, count: 1, shards: shards[i], clock: clocks[i] });
    }
    let cursor = 1;
    for (const group of groups) {
      group.start = cursor;
      group.end = cursor + group.count - 1;
      cursor = group.end + 1;
      delete group.key;
    }
    return groups;
  }

  function createMachinePlan(model, productionResult, shardBudget, compact = true) {
    const used = [];
    productionResult.network.recipes.forEach((recipe, index) => {
      const required = productionResult.machineEquivalents[index] || 0;
      if (required <= 1e-7) return;
      const machine = model.machines.get(recipe.machineId) || { name: recipe.machineName, canOverclock: true };
      used.push({ recipe, recipeIndex: index, required, canOverclock: machine.canOverclock !== false });
    });
    const counted = planMachineCounts(used, shardBudget, compact);
    return counted.map(group => ({
      ...group,
      configuration: compressMachineConfiguration(group.machines, group.shards, group.required)
    }));
  }

  function recipeRateMap(recipe, direction, multiplier) {
    const result = new Map();
    for (const part of recipe[direction]) result.set(part.item, (result.get(part.item) || 0) + part.rate * multiplier);
    return result;
  }

  function buildFlowEdges(model, productionResult, machinePlan) {
    const targetId = productionResult.network.targetId;
    const producerMap = new Map();
    const consumerMap = new Map();
    const planByRecipeId = new Map(machinePlan.map(group => [group.recipe.id, group]));

    for (const group of machinePlan) {
      const outputs = recipeRateMap(group.recipe, 'outputs', group.required);
      const inputs = recipeRateMap(group.recipe, 'inputs', group.required);
      for (const [itemId, amount] of outputs) {
        if (!producerMap.has(itemId)) producerMap.set(itemId, []);
        producerMap.get(itemId).push({ nodeId: group.recipe.id, amount });
      }
      for (const [itemId, amount] of inputs) {
        if (!consumerMap.has(itemId)) consumerMap.set(itemId, []);
        consumerMap.get(itemId).push({ nodeId: group.recipe.id, amount });
      }
    }

    if (!consumerMap.has(targetId)) consumerMap.set(targetId, []);
    consumerMap.get(targetId).push({ nodeId: 'FINAL_OUTPUT', amount: productionResult.maxOutput });

    for (const usage of productionResult.resourceUsage) {
      if (usage.used <= EPS) continue;
      if (!producerMap.has(usage.itemId)) producerMap.set(usage.itemId, []);
      producerMap.get(usage.itemId).unshift({ nodeId: `RAW:${usage.itemId}`, amount: usage.used });
    }

    const edges = [];
    const excess = [];
    const itemIds = new Set([...producerMap.keys(), ...consumerMap.keys()]);
    for (const itemId of itemIds) {
      const producers = (producerMap.get(itemId) || []).map(x => ({ ...x, remaining: x.amount }));
      const consumers = (consumerMap.get(itemId) || []).map(x => ({ ...x, remaining: x.amount }));
      for (const consumer of consumers) {
        for (const producer of producers) {
          if (consumer.remaining <= EPS) break;
          if (producer.remaining <= EPS) continue;
          const amount = Math.min(consumer.remaining, producer.remaining);
          if (amount > EPS) {
            edges.push({ from: producer.nodeId, to: consumer.nodeId, itemId, amount });
            producer.remaining -= amount;
            consumer.remaining -= amount;
          }
        }
      }
      for (const producer of producers) {
        if (producer.remaining <= 1e-6 || producer.nodeId.startsWith('RAW:')) continue;
        const item = model.items.get(itemId);
        if (item && !item.fluid && item.sinkPoints > 0) {
          edges.push({ from: producer.nodeId, to: `SINK:${itemId}`, itemId, amount: producer.remaining });
        } else {
          excess.push({ from: producer.nodeId, itemId, amount: producer.remaining });
        }
      }
    }

    return { edges, excess, planByRecipeId };
  }

  function tarjanScc(nodes, adjacency) {
    let index = 0;
    const stack = [];
    const onStack = new Set();
    const indices = new Map();
    const low = new Map();
    const components = [];

    function visit(node) {
      indices.set(node, index);
      low.set(node, index);
      index += 1;
      stack.push(node);
      onStack.add(node);
      for (const next of adjacency.get(node) || []) {
        if (!indices.has(next)) {
          visit(next);
          low.set(node, Math.min(low.get(node), low.get(next)));
        } else if (onStack.has(next)) low.set(node, Math.min(low.get(node), indices.get(next)));
      }
      if (low.get(node) === indices.get(node)) {
        const component = [];
        while (stack.length) {
          const member = stack.pop();
          onStack.delete(member);
          component.push(member);
          if (member === node) break;
        }
        components.push(component);
      }
    }

    for (const node of nodes) if (!indices.has(node)) visit(node);
    return components;
  }

  function assignStages(machinePlan, edges) {
    const recipeNodes = machinePlan.map(group => group.recipe.id);
    const recipeSet = new Set(recipeNodes);
    const adjacency = new Map(recipeNodes.map(id => [id, new Set()]));
    for (const edge of edges) {
      if (recipeSet.has(edge.from) && recipeSet.has(edge.to)) adjacency.get(edge.from).add(edge.to);
    }
    const components = tarjanScc(recipeNodes, adjacency);
    const componentOf = new Map();
    components.forEach((component, index) => component.forEach(node => componentOf.set(node, index)));
    const dag = new Map(components.map((_, index) => [index, new Set()]));
    const indegree = new Array(components.length).fill(0);
    for (const [from, nextNodes] of adjacency.entries()) {
      for (const to of nextNodes) {
        const a = componentOf.get(from);
        const b = componentOf.get(to);
        if (a !== b && !dag.get(a).has(b)) {
          dag.get(a).add(b);
          indegree[b] += 1;
        }
      }
    }
    const queue = [];
    const depth = new Array(components.length).fill(1);
    indegree.forEach((value, index) => { if (value === 0) queue.push(index); });
    while (queue.length) {
      const current = queue.shift();
      for (const next of dag.get(current)) {
        depth[next] = Math.max(depth[next], depth[current] + 1);
        indegree[next] -= 1;
        if (indegree[next] === 0) queue.push(next);
      }
    }
    const stages = new Map();
    const loopNodes = new Set();
    components.forEach((component, index) => {
      const selfLoop = component.length === 1 && adjacency.get(component[0])?.has(component[0]);
      if (component.length > 1 || selfLoop) component.forEach(node => loopNodes.add(node));
      component.forEach(node => stages.set(node, depth[index]));
    });
    return { stages, loopNodes };
  }

  function buildDisplayPlan(model, productionResult, shardBudget, compact = true) {
    const machinePlan = createMachinePlan(model, productionResult, shardBudget, compact);
    const flow = buildFlowEdges(model, productionResult, machinePlan);
    const staging = assignStages(machinePlan, flow.edges);
    const sorted = [...machinePlan].sort((a, b) => {
      const stageA = staging.stages.get(a.recipe.id) || 1;
      const stageB = staging.stages.get(b.recipe.id) || 1;
      return stageA - stageB || a.recipe.name.localeCompare(b.recipe.name);
    });
    sorted.forEach((group, index) => {
      group.stage = staging.stages.get(group.recipe.id) || 1;
      group.loop = staging.loopNodes.has(group.recipe.id);
      group.groupId = `G${String(index + 1).padStart(2, '0')}`;
    });
    const groupIdByNode = new Map(sorted.map(group => [group.recipe.id, group.groupId]));
    for (const usage of productionResult.resourceUsage.filter(x => x.used > EPS)) groupIdByNode.set(`RAW:${usage.itemId}`, `R-${model.items.get(usage.itemId)?.name || usage.itemId}`);
    const sinks = [...new Set(flow.edges.filter(edge => edge.to.startsWith('SINK:')).map(edge => edge.to))];
    for (const sinkId of sinks) groupIdByNode.set(sinkId, 'SINK');
    groupIdByNode.set('FINAL_OUTPUT', 'FINAL');

    const incoming = new Map();
    const outgoing = new Map();
    for (const edge of flow.edges) {
      if (!incoming.has(edge.to)) incoming.set(edge.to, []);
      if (!outgoing.has(edge.from)) outgoing.set(edge.from, []);
      incoming.get(edge.to).push(edge);
      outgoing.get(edge.from).push(edge);
    }
    return {
      groups: sorted,
      edges: flow.edges,
      excess: flow.excess,
      sinks,
      incoming,
      outgoing,
      groupIdByNode,
      totalMachines: sorted.reduce((sum, group) => sum + group.machines, 0),
      totalShards: sorted.reduce((sum, group) => sum + group.shards, 0)
    };
  }

  function createDemoModel() {
    const itemsArray = [
      ['iron-ore', 'Iron Ore', false],
      ['iron-ingot', 'Iron Ingot', false],
      ['iron-plate', 'Iron Plate', false],
      ['iron-rod', 'Iron Rod', false],
      ['screw', 'Screw', false],
      ['reinforced-iron-plate', 'Reinforced Iron Plate', false]
    ];
    const items = new Map(itemsArray.map(([id, name, fluid]) => [id, { id, name, fluid, form: fluid ? 'RF_LIQUID' : 'RF_SOLID', seasonal: false, naturalResource: id === 'iron-ore', sinkPoints: 1 }]));
    const machines = new Map([
      ['smelter', { id: 'smelter', name: 'Smelter', canOverclock: true }],
      ['constructor', { id: 'constructor', name: 'Constructor', canOverclock: true }],
      ['assembler', { id: 'assembler', name: 'Assembler', canOverclock: true }]
    ]);
    const recipes = [
      { id: 'iron-ingot-recipe', name: 'Iron Ingot', machineId: 'smelter', machineName: 'Smelter', alternate: false, resourceConversion: false, seasonal: false, inputs: [{ item: 'iron-ore', rate: 30 }], outputs: [{ item: 'iron-ingot', rate: 30 }] },
      { id: 'iron-plate-recipe', name: 'Iron Plate', machineId: 'constructor', machineName: 'Constructor', alternate: false, resourceConversion: false, seasonal: false, inputs: [{ item: 'iron-ingot', rate: 30 }], outputs: [{ item: 'iron-plate', rate: 20 }] },
      { id: 'iron-rod-recipe', name: 'Iron Rod', machineId: 'constructor', machineName: 'Constructor', alternate: false, resourceConversion: false, seasonal: false, inputs: [{ item: 'iron-ingot', rate: 15 }], outputs: [{ item: 'iron-rod', rate: 15 }] },
      { id: 'screw-recipe', name: 'Screw', machineId: 'constructor', machineName: 'Constructor', alternate: false, resourceConversion: false, seasonal: false, inputs: [{ item: 'iron-rod', rate: 10 }], outputs: [{ item: 'screw', rate: 40 }] },
      { id: 'reinforced-plate-recipe', name: 'Reinforced Iron Plate', machineId: 'assembler', machineName: 'Assembler', alternate: false, resourceConversion: false, seasonal: false, inputs: [{ item: 'iron-plate', rate: 30 }, { item: 'screw', rate: 60 }], outputs: [{ item: 'reinforced-iron-plate', rate: 5 }] }
    ];
    const recipesByOutput = new Map();
    const recipesByInput = new Map();
    for (const recipe of recipes) {
      for (const output of recipe.outputs) {
        if (!recipesByOutput.has(output.item)) recipesByOutput.set(output.item, []);
        recipesByOutput.get(output.item).push(recipe);
      }
      for (const input of recipe.inputs) {
        if (!recipesByInput.has(input.item)) recipesByInput.set(input.item, []);
        recipesByInput.get(input.item).push(recipe);
      }
    }
    return {
      items,
      machines,
      recipes,
      recipesByOutput,
      recipesByInput,
      targets: [...recipesByOutput.keys()].map(id => items.get(id)).sort((a, b) => a.name.localeCompare(b.name)),
      source: 'demo'
    };
  }

  return {
    EPS,
    decodeDocsBuffer,
    parseDocsJson,
    getAllowedRecipeSet,
    buildRelevantNetwork,
    solveProduction,
    createMachinePlan,
    buildFlowEdges,
    buildDisplayPlan,
    createDemoModel,
    machineOptions,
    compressMachineConfiguration,
    LPSolver
  };
});
