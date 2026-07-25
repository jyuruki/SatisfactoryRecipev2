const assert = require('assert');
const Core = require('../core.js');

const model = Core.createDemoModel();
const target = 'reinforced-iron-plate';
const result = Core.solveProduction(model, target, { 'iron-ore': 180 }, {
  recipeMode: 'standard',
  unlockedAlternates: new Set()
});

assert.strictEqual(result.status, 'optimal');
assert(Math.abs(result.maxOutput - 15) < 1e-4, `Expected 15 RIP/min, received ${result.maxOutput}`);

const planNoShards = Core.buildDisplayPlan(model, result, 0, true);
assert.strictEqual(planNoShards.totalMachines, 22, `Expected 22 machines without shards, received ${planNoShards.totalMachines}`);
assert.strictEqual(planNoShards.totalShards, 0);

const planWithShards = Core.buildDisplayPlan(model, result, 100, true);
assert(planWithShards.totalMachines < 22, 'Expected shards to reduce machine count');
assert(planWithShards.totalShards <= 100);
assert(planWithShards.edges.some(edge => edge.itemId === 'iron-rod' && edge.to === 'screw-recipe'));
assert(planWithShards.edges.some(edge => edge.itemId === 'screw' && edge.to === 'reinforced-plate-recipe'));

const lowResource = Core.solveProduction(model, target, { 'iron-ore': 12 }, {
  recipeMode: 'standard',
  unlockedAlternates: new Set()
});
assert(Math.abs(lowResource.maxOutput - 1) < 1e-4, `Expected 1 RIP/min, received ${lowResource.maxOutput}`);

console.log('All core tests passed.');

const syntheticDocs = [
  {
    NativeClass: "/Script/CoreUObject.Class'/Script/FactoryGame.FGResourceDescriptor'",
    Classes: [
      { ClassName: 'Desc_TestOre_C', mDisplayName: 'Test Ore', mForm: 'RF_SOLID' }
    ]
  },
  {
    NativeClass: "/Script/CoreUObject.Class'/Script/FactoryGame.FGItemDescriptor'",
    Classes: [
      { ClassName: 'Desc_TestIngot_C', mDisplayName: 'Test Ingot', mForm: 'RF_SOLID' }
    ]
  },
  {
    NativeClass: "/Script/CoreUObject.Class'/Script/FactoryGame.FGBuildableManufacturer'",
    Classes: [
      { ClassName: 'Build_TestSmelter_C', mDisplayName: 'Test Smelter', mCanChangePotential: 'True', mMinPotential: '0.01' }
    ]
  },
  {
    NativeClass: "/Script/CoreUObject.Class'/Script/FactoryGame.FGRecipe'",
    Classes: [
      {
        ClassName: 'Recipe_TestIngot_C',
        mDisplayName: 'Test Ingot',
        mManufactoringDuration: '2.0',
        mProducedIn: "(/Game/Test.Build_TestSmelter_C)",
        mIngredients: "((ItemClass=/Game/Test.Desc_TestOre_C,Amount=1))",
        mProduct: "((ItemClass=/Game/Test.Desc_TestIngot_C,Amount=1))"
      }
    ]
  }
];
const parsed = Core.parseDocsJson(syntheticDocs);
assert.strictEqual(parsed.recipes.length, 1);
assert.strictEqual(parsed.recipes[0].inputs[0].rate, 30);
assert.strictEqual(parsed.targets[0].name, 'Test Ingot');
console.log('Synthetic Docs parser test passed.');

function buildSyntheticByproductDocs(byproductForm, byproductSinkPoints) {
  return [
    {
      NativeClass: "/Script/CoreUObject.Class'/Script/FactoryGame.FGResourceDescriptor'",
      Classes: [
        { ClassName: 'Desc_ByproductOre_C', mDisplayName: 'Byproduct Ore', mForm: 'RF_SOLID', mResourceSinkPoints: '1' }
      ]
    },
    {
      NativeClass: "/Script/CoreUObject.Class'/Script/FactoryGame.FGItemDescriptor'",
      Classes: [
        { ClassName: 'Desc_ByproductTarget_C', mDisplayName: 'Byproduct Target', mForm: 'RF_SOLID', mResourceSinkPoints: '1' },
        { ClassName: 'Desc_ByproductWaste_C', mDisplayName: 'Byproduct Waste', mForm: byproductForm, mResourceSinkPoints: String(byproductSinkPoints) }
      ]
    },
    {
      NativeClass: "/Script/CoreUObject.Class'/Script/FactoryGame.FGBuildableManufacturer'",
      Classes: [
        { ClassName: 'Build_ByproductMachine_C', mDisplayName: 'Byproduct Machine', mCanChangePotential: 'True', mMinPotential: '0.01' }
      ]
    },
    {
      NativeClass: "/Script/CoreUObject.Class'/Script/FactoryGame.FGRecipe'",
      Classes: [
        {
          ClassName: 'Recipe_ByproductTarget_C',
          mDisplayName: 'Byproduct Target',
          mManufactoringDuration: '6.0',
          mProducedIn: "(/Game/Test.Build_ByproductMachine_C)",
          mIngredients: "((ItemClass=/Game/Test.Desc_ByproductOre_C,Amount=3))",
          mProduct: "((ItemClass=/Game/Test.Desc_ByproductTarget_C,Amount=1),(ItemClass=/Game/Test.Desc_ByproductWaste_C,Amount=1))"
        }
      ]
    }
  ];
}

const sinkableByproductModel = Core.parseDocsJson(buildSyntheticByproductDocs('RF_SOLID', 1));
const sinkableByproductResult = Core.solveProduction(
  sinkableByproductModel,
  'Desc_ByproductTarget_C',
  { Desc_ByproductOre_C: 30 },
  { recipeMode: 'standard', unlockedAlternates: new Set() }
);
assert.strictEqual(sinkableByproductResult.status, 'optimal');
assert(Math.abs(sinkableByproductResult.maxOutput - 10) < 1e-4);
const sinkableByproductPlan = Core.buildDisplayPlan(sinkableByproductModel, sinkableByproductResult, 0, true);
assert(sinkableByproductPlan.edges.some(edge => edge.to === 'SINK:Desc_ByproductWaste_C'));
console.log('Sinkable solid byproduct routing test passed.');

const fluidByproductModel = Core.parseDocsJson(buildSyntheticByproductDocs('RF_LIQUID', 0));
const fluidByproductResult = Core.solveProduction(
  fluidByproductModel,
  'Desc_ByproductTarget_C',
  { Desc_ByproductOre_C: 30 },
  { recipeMode: 'standard', unlockedAlternates: new Set() }
);
assert.strictEqual(fluidByproductResult.status, 'zero-output');
console.log('Non-sinkable byproduct balance test passed.');


const resourceConversionDocs = [
  {
    NativeClass: "/Script/CoreUObject.Class'/Script/FactoryGame.FGResourceDescriptor'",
    Classes: [
      { ClassName: 'Desc_TestIronOre_C', mDisplayName: 'Iron Ore', mForm: 'RF_SOLID' },
      { ClassName: 'Desc_TestSAM_C', mDisplayName: 'SAM', mForm: 'RF_SOLID' }
    ]
  },
  {
    NativeClass: "/Script/CoreUObject.Class'/Script/FactoryGame.FGItemDescriptor'",
    Classes: [
      { ClassName: 'Desc_TestReanimatedSAM_C', mDisplayName: 'Reanimated SAM', mForm: 'RF_SOLID' },
      { ClassName: 'Desc_TestIronIngot_C', mDisplayName: 'Iron Ingot', mForm: 'RF_SOLID' },
      { ClassName: 'Desc_TestRod_C', mDisplayName: 'Iron Rod', mForm: 'RF_SOLID' },
      { ClassName: 'Desc_TestScrew_C', mDisplayName: 'Screw', mForm: 'RF_SOLID' }
    ]
  },
  {
    NativeClass: "/Script/CoreUObject.Class'/Script/FactoryGame.FGBuildableManufacturer'",
    Classes: [
      { ClassName: 'Build_TestConstructor_C', mDisplayName: 'Constructor', mCanChangePotential: 'True', mMinPotential: '0.01' },
      { ClassName: 'Build_TestSmelter_C', mDisplayName: 'Smelter', mCanChangePotential: 'True', mMinPotential: '0.01' },
      { ClassName: 'Build_TestConverter_C', mDisplayName: 'Converter', mCanChangePotential: 'True', mMinPotential: '0.01' }
    ]
  },
  {
    NativeClass: "/Script/CoreUObject.Class'/Script/FactoryGame.FGRecipe'",
    Classes: [
      {
        ClassName: 'Recipe_TestReanimatedSAM_C', mDisplayName: 'Reanimated SAM', mManufactoringDuration: '6',
        mProducedIn: '(/Game/Test.Build_TestConstructor_C)',
        mIngredients: '((ItemClass=/Game/Test.Desc_TestSAM_C,Amount=4))',
        mProduct: '((ItemClass=/Game/Test.Desc_TestReanimatedSAM_C,Amount=1))'
      },
      {
        ClassName: 'Recipe_TestIronOreConversion_C', mDisplayName: 'Iron Ore', mManufactoringDuration: '6',
        mProducedIn: '(/Game/Test.Build_TestConverter_C)',
        mIngredients: '((ItemClass=/Game/Test.Desc_TestReanimatedSAM_C,Amount=1))',
        mProduct: '((ItemClass=/Game/Test.Desc_TestIronOre_C,Amount=12))'
      },
      {
        ClassName: 'Recipe_TestIronIngot_C', mDisplayName: 'Iron Ingot', mManufactoringDuration: '2',
        mProducedIn: '(/Game/Test.Build_TestSmelter_C)',
        mIngredients: '((ItemClass=/Game/Test.Desc_TestIronOre_C,Amount=1))',
        mProduct: '((ItemClass=/Game/Test.Desc_TestIronIngot_C,Amount=1))'
      },
      {
        ClassName: 'Recipe_TestIronRod_C', mDisplayName: 'Iron Rod', mManufactoringDuration: '4',
        mProducedIn: '(/Game/Test.Build_TestConstructor_C)',
        mIngredients: '((ItemClass=/Game/Test.Desc_TestIronIngot_C,Amount=1))',
        mProduct: '((ItemClass=/Game/Test.Desc_TestRod_C,Amount=1))'
      },
      {
        ClassName: 'Recipe_TestScrew_C', mDisplayName: 'Screw', mManufactoringDuration: '6',
        mProducedIn: '(/Game/Test.Build_TestConstructor_C)',
        mIngredients: '((ItemClass=/Game/Test.Desc_TestRod_C,Amount=1))',
        mProduct: '((ItemClass=/Game/Test.Desc_TestScrew_C,Amount=4))'
      }
    ]
  }
];

const conversionModel = Core.parseDocsJson(resourceConversionDocs);
const conversionRecipe = conversionModel.recipes.find(recipe => recipe.id === 'Recipe_TestIronOreConversion_C');
assert(conversionRecipe.resourceConversion, 'Expected the recipe that manufactures Iron Ore to be classified as a resource conversion');
const standardAllowed = Core.getAllowedRecipeSet(conversionModel, 'standard', new Set());
assert(!standardAllowed.has(conversionRecipe.id), 'Normal mode must exclude Converter resource recipes');
const standardNetwork = Core.buildRelevantNetwork(conversionModel, 'Desc_TestScrew_C', standardAllowed);
assert.deepStrictEqual([...standardNetwork.externalItems], ['Desc_TestIronOre_C'], 'Screws should ask only for normal Iron Ore in Normal mode');
const selectedAllowed = Core.getAllowedRecipeSet(conversionModel, 'unlocked', new Set(['Recipe_TestIronOreConversion_C']));
assert(selectedAllowed.has(conversionRecipe.id), 'Selected resource conversions must be enabled in My unlocked recipes mode');
console.log('Normal-node and opt-in resource-conversion test passed.');
