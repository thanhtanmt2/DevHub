'use strict';

module.exports = (sequelize, DataTypes) => {
  const Interviewer = sequelize.define('Interviewer', {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    name: {
      type: DataTypes.STRING(150),
      allowNull: false,
    },
    title: {
      type: DataTypes.STRING(150),
      allowNull: true,
    },
    // Email nhận thông báo xếp lịch và nhắc trước giờ phỏng vấn; ứng viên rê chuột vào tên người phỏng vấn cũng thấy
    email: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    default_meet_url: {
      type: DataTypes.STRING(500),
      allowNull: true,
    },
    // Giờ rảnh nhận phỏng vấn: null = chưa đặt (mọi giờ đều mở); xem utils/interviewAvailability.js
    availability: {
      type: DataTypes.JSONB,
      allowNull: true,
    },
    share_token: {
      type: DataTypes.STRING(100),
      defaultValue: DataTypes.UUIDV4,
      allowNull: true,
      unique: true,
    },
    is_active: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
    },
  }, {
    tableName: 'interviewers',
    timestamps: true,
    underscored: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  });

  return Interviewer;
};
