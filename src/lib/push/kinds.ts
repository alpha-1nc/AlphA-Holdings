/** NotificationSetting의 kind. 행이 없으면 켜진 것으로 본다. */
export const NOTIFICATION_KINDS = ['review', 'rank', 'failure', 'expiry'] as const

export type NotificationKind = (typeof NOTIFICATION_KINDS)[number]
