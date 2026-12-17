// Condenses MongoDB explain('executionStats') output into the few numbers
// that tell the story: which plan, how many keys/docs examined, how fast.

export function summarizeExplain(explain) {
  const qp = explain?.queryPlanner || {};
  const es = explain?.executionStats || {};
  const winning = qp.winningPlan?.queryPlan || qp.winningPlan || {};
  const stages = [];
  const indexes = new Set();
  let multiKey = false;
  walk(winning, (n) => {
    if (n.stage) stages.push(n.stage);
    if (n.indexName) indexes.add(n.indexName);
    if (n.isMultiKey) multiKey = true;
  });
  const usesIndex = stages.some((s) => /IXSCAN|IDHACK|EXPRESS|COUNT_SCAN|DISTINCT_SCAN/.test(s));
  const docs = es.totalDocsExamined ?? 0;
  const keys = es.totalKeysExamined ?? 0;
  const returned = es.nReturned ?? 0;
  const inMemorySort = stages.includes('SORT');
  // An index can be in use and still be the wrong one: it walks far more keys
  // or documents than it returns, or the results are sorted in memory.
  const wasteful = Math.max(docs, keys) > Math.max(20, returned * 5);
  let verdict = 'good';
  let note = null;
  if (stages.includes('COLLSCAN')) {
    verdict = 'scan';
    note = `Reads every document in the collection (${docs.toLocaleString('en-US')}).`;
  } else if (usesIndex && (wasteful || inMemorySort)) {
    verdict = 'weak';
    note = [
      wasteful ? `Uses an index, but examines ${Math.max(docs, keys).toLocaleString('en-US')} to return ${returned.toLocaleString('en-US')}.` : 'Uses an index to find the documents.',
      inMemorySort ? 'Then sorts them in memory (SORT stage).' : '',
    ].filter(Boolean).join(' ');
  }
  return {
    verdict,
    note,
    plan: stages.join(' ← ') || 'n/a',
    usesIndex,
    collectionScan: stages.includes('COLLSCAN'),
    inMemorySort,
    indexes: [...indexes],
    multiKey,
    nReturned: es.nReturned,
    totalKeysExamined: es.totalKeysExamined,
    totalDocsExamined: es.totalDocsExamined,
    executionTimeMillis: es.executionTimeMillis,
    rejectedPlans: (qp.rejectedPlans || []).length,
  };
}

function walk(node, visit) {
  if (!node || typeof node !== 'object') return;
  visit(node);
  if (node.queryPlan) walk(node.queryPlan, visit);
  if (node.inputStage) walk(node.inputStage, visit);
  for (const s of node.inputStages || []) walk(s, visit);
}
