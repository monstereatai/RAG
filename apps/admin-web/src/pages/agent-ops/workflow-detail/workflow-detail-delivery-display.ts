import type React from 'react';

export const deliverySectionStyle: React.CSSProperties = {
  marginTop: 16,
  padding: 16,
  background: '#f8fafc',
  borderRadius: 8,
};

export const deliveryFieldLabelStyle: React.CSSProperties = {
  display: 'block',
  color: '#475467',
  fontSize: 12,
  marginBottom: 4,
};

export const formatDateTime = (value?: string | null) => {
  if (!value) return '-';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
};

export const shortDigest = (value?: string | null, length = 14) =>
  value ? `${value.slice(0, length)}${value.length > length ? '…' : ''}` : '-';

/** 仅把 http(s) 链接渲染为可点击地址，避免未知协议被直接打开。 */
export const safeHttpUrl = (value?: string | null) =>
  value && /^https?:\/\//i.test(value.trim()) ? value.trim() : null;
