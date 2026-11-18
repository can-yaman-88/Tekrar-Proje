/**
 * A student's attachment space, as the bucket's upload policy counts it
 * (20261018000100_attachment_quota_1gb.sql). One place for every function
 * that copies a file into it.
 */
export const ATTACHMENT_QUOTA_BYTES = 1024 * 1024 * 1024;
export const ATTACHMENT_QUOTA_LABEL = '1 GB';
