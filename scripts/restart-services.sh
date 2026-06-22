#!/bin/bash

# ============================================================
# RESTART SERVICES SCRIPT FOR MOTNIC BACKEND
# ============================================================

echo "🔄 Restarting Motnic Backend services..."

cd /home/ec2-user/motnic-backend

# Stop all services
echo "Stopping services..."
sudo docker-compose -f docker-compose.prod.yml down

# Remove old containers
echo "Cleaning up..."
sudo docker system prune -f

# Start services again
echo "Starting services..."
sudo docker-compose -f docker-compose.prod.yml up -d

# Wait for services to be ready
echo "Waiting for services to start..."
sleep 10

# Check status
echo "Checking service status..."
sudo docker-compose -f docker-compose.prod.yml ps

# Health check
echo "Running health check..."
if curl -f http://localhost:3000/health > /dev/null 2>&1; then
  echo "✓ Services are healthy"
else
  echo "⚠ Services may not be ready yet. Check logs with: docker-compose logs -f"
fi

echo "✓ Restart complete!"
