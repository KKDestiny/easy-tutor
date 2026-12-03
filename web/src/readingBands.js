/** 课外书与媒体库共用的学段（与服务端 READING_BANDS 保持一致）。 */
export const READING_BANDS = ['学龄前', '1-2 年级', '3-4 年级', '5-6 年级', '初中', '高中'];

/** 文件夹学段：空字符串表示「全部」，'通用' 表示未限定学段。 */
export const STAGE_FILTERS = ['通用', ...READING_BANDS];
