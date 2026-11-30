export function createPaymentHistoryState() {
  return {
    entries: {},
    expanded: {},
    loading: {},
    requestIds: {},
  };
}

export function togglePaymentHistoryExpanded(state, orderId) {
  return {
    ...state,
    expanded: {
      ...state.expanded,
      [orderId]: !state.expanded[orderId],
    },
  };
}

export function beginPaymentHistoryLoad(state, orderId, requestId) {
  const nextRequestId = requestId ?? (state.requestIds[orderId] || 0) + 1;
  return {
    ...state,
    requestIds: { ...state.requestIds, [orderId]: nextRequestId },
    loading: { ...state.loading, [orderId]: true },
  };
}

export function completePaymentHistoryLoad(state, orderId, payments, requestId) {
  if (requestId !== undefined && state.requestIds[orderId] !== requestId) return state;
  const loading = { ...state.loading };
  delete loading[orderId];
  return {
    ...state,
    entries: { ...state.entries, [orderId]: { payments } },
    loading,
  };
}

export function failPaymentHistoryLoad(state, orderId, error, requestId) {
  if (requestId !== undefined && state.requestIds[orderId] !== requestId) return state;
  const loading = { ...state.loading };
  delete loading[orderId];
  const previousEntry = state.entries[orderId] || {};
  return {
    ...state,
    entries: { ...state.entries, [orderId]: { ...previousEntry, error } },
    loading,
  };
}

export function invalidatePaymentHistory(state, orderId) {
  const entry = state.entries[orderId];
  if (!entry) return state;
  return {
    ...state,
    entries: {
      ...state.entries,
      [orderId]: { ...entry, stale: true },
    },
  };
}
