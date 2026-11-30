export function createPaymentHistoryState() {
  return {
    entries: {},
    expanded: {},
    loading: {},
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

export function beginPaymentHistoryLoad(state, orderId) {
  const entries = { ...state.entries };
  delete entries[orderId];
  return {
    ...state,
    entries,
    loading: { ...state.loading, [orderId]: true },
  };
}

export function completePaymentHistoryLoad(state, orderId, payments) {
  const loading = { ...state.loading };
  delete loading[orderId];
  return {
    ...state,
    entries: { ...state.entries, [orderId]: { payments } },
    loading,
  };
}

export function failPaymentHistoryLoad(state, orderId, error) {
  const loading = { ...state.loading };
  delete loading[orderId];
  return {
    ...state,
    entries: { ...state.entries, [orderId]: { error } },
    loading,
  };
}

export function invalidatePaymentHistory(state, orderId) {
  const entries = { ...state.entries };
  delete entries[orderId];
  return { ...state, entries };
}
