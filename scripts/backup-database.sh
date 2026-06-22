#!/bin/bash

# ============================================================
# DATABASE BACKUP SCRIPT FOR MOTNIC BACKEND
# Automatically backs up PostgreSQL database
# ============================================================

BACKUP_DIR="/home/ec2-user/motnic-backend/backups"
TIMESTAMP=$(date +%Y%m%d_%H%M%S)
BACKUP_FILE="$BACKUP_DIR/motnic_backup_$TIMESTAMP.sql"
MAX_BACKUPS=30  # Keep last 30 backups

# Create backup directory
mkdir -p $BACKUP_DIR

# Perform backup
echo "Creating database backup: $BACKUP_FILE"
sudo docker-compose -f /home/ec2-user/motnic-backend/docker-compose.prod.yml exec -T postgres \
  pg_dump -U postgres motnic > "$BACKUP_FILE"

if [ $? -eq 0 ]; then
  echo "✓ Backup successful: $BACKUP_FILE"
  
  # Compress backup
  gzip "$BACKUP_FILE"
  echo "✓ Backup compressed: ${BACKUP_FILE}.gz"
  
  # Upload to S3 (optional)
  # aws s3 cp "${BACKUP_FILE}.gz" s3://your-backup-bucket/
  
  # Remove old backups (keep only last 30)
  BACKUP_COUNT=$(ls -1 "$BACKUP_DIR" | wc -l)
  if [ $BACKUP_COUNT -gt $MAX_BACKUPS ]; then
    echo "Removing old backups..."
    ls -t1 "$BACKUP_DIR" | tail -n +$((MAX_BACKUPS+1)) | xargs -I {} rm "$BACKUP_DIR/{}"
  fi
else
  echo "✗ Backup failed!"
  exit 1
fi
