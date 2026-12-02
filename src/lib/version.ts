export const APP_VERSION: string = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0.dev'
export const APP_BASE_VERSION: string = typeof __APP_BASE_VERSION__ !== 'undefined' ? __APP_BASE_VERSION__ : '0.0.0'
export const APP_COMMIT_ID: string = typeof __APP_COMMIT_ID__ !== 'undefined' ? __APP_COMMIT_ID__ : 'dev'
export const APP_VERSION_CODE: number = typeof __APP_VERSION_CODE__ !== 'undefined' ? __APP_VERSION_CODE__ : 1
export const OTA_ORIGIN: string =
  typeof __OTA_ORIGIN__ !== 'undefined' ? __OTA_ORIGIN__ : 'https://updates.invalid'
