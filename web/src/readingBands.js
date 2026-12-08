/** 课外书与媒体库共用的学段（与服务端 READING_BANDS 保持一致）。 */
export const READING_BANDS = ['学龄前', '1-2 年级', '3-4 年级', '5-6 年级', '初中', '高中'];

/** 学段到年级的展开，知识库适用年级选择器共用。 */
export const BAND_GRADES = {
  学龄前: ['小班', '中班', '大班'],
  '1-2 年级': ['一年级', '二年级'],
  '3-4 年级': ['三年级', '四年级'],
  '5-6 年级': ['五年级', '六年级'],
  初中: ['初一', '初二', '初三'],
  高中: ['高一', '高二', '高三'],
};

export function gradesForBand(band) {
  return BAND_GRADES[band] || [];
}

/** 文件夹学段：空字符串表示「全部」，'通用' 表示未限定学段。 */
export const STAGE_FILTERS = ['通用', ...READING_BANDS];
