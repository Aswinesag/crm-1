export const assignmentTypes = Object.freeze([
  { key: 'Product', label: 'Product', path: 'products' },
  { key: 'RawMaterial', label: 'Raw material', path: 'raw-materials' },
  { key: 'Component', label: 'Component', path: 'components' },
]);

export const assignmentTypeLabel = (type) => assignmentTypes.find((entry) => entry.key === type)?.label || 'Unknown item type';
export const assignmentItemLabel = (item) => item ? `${item.productCode || item.materialCode || item.componentCode || ''} — ${item.productName || item.materialName || item.componentName || 'Unavailable item'}` : 'Unavailable item';
export const canReviewAssignment = (row) => row?.canCreateAssignment === true && assignmentTypes.some((entry) => entry.key === row.itemType) && typeof row.item?._id === 'string' && /^[a-f\d]{24}$/i.test(row.item._id);
export const assignmentOwner = (token, snapshot, canManage) => token && snapshot ? JSON.stringify([token, snapshot.configurationVersion, canManage]) : null;
