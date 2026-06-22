#!/bin/bash

# ============================================================
# MOTNIC BACKEND — AWS EC2 DEPLOYMENT SCRIPT
# Usage: bash scripts/deploy-ec2.sh
# ============================================================

set -e

# Color output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

echo -e "${GREEN}🚀 Starting Motnic Backend Deployment to EC2${NC}"

# Configuration
REPO_URL="https://github.com/your-username/motnic-backend.git"
BRANCH="main"
APP_DIR="/home/ec2-user/motnic-backend"
USER="ec2-user"

# Step 1: Update system
echo -e "${YELLOW}Step 1: Updating system packages...${NC}"
sudo yum update -y
sudo yum upgrade -y

# Step 2: Install Docker
echo -e "${YELLOW}Step 2: Installing Docker...${NC}"
if ! command -v docker &> /dev/null; then
    sudo yum install docker -y
    sudo systemctl enable docker
    sudo systemctl start docker
    sudo usermod -aG docker $USER
    echo -e "${GREEN}✓ Docker installed${NC}"
else
    echo -e "${GREEN}✓ Docker already installed${NC}"
fi

# Step 3: Install Docker Compose
echo -e "${YELLOW}Step 3: Installing Docker Compose...${NC}"
if ! command -v docker-compose &> /dev/null; then
    sudo curl -L "https://github.com/docker/compose/releases/latest/download/docker-compose-$(uname -s)-$(uname -m)" -o /usr/local/bin/docker-compose
    sudo chmod +x /usr/local/bin/docker-compose
    echo -e "${GREEN}✓ Docker Compose installed${NC}"
else
    echo -e "${GREEN}✓ Docker Compose already installed${NC}"
fi

# Step 4: Install Node.js (optional - for PM2 locally)
echo -e "${YELLOW}Step 4: Installing Node.js...${NC}"
if ! command -v node &> /dev/null; then
    curl -sL https://rpm.nodesource.com/setup_20.x | sudo bash -
    sudo yum install -y nodejs
    echo -e "${GREEN}✓ Node.js installed${NC}"
else
    echo -e "${GREEN}✓ Node.js already installed${NC}"
fi

# Step 5: Install Git
echo -e "${YELLOW}Step 5: Installing Git...${NC}"
if ! command -v git &> /dev/null; then
    sudo yum install git -y
    echo -e "${GREEN}✓ Git installed${NC}"
else
    echo -e "${GREEN}✓ Git already installed${NC}"
fi

# Step 6: Clone or update repository
echo -e "${YELLOW}Step 6: Setting up repository...${NC}"
if [ ! -d "$APP_DIR" ]; then
    git clone --branch $BRANCH $REPO_URL $APP_DIR
    echo -e "${GREEN}✓ Repository cloned${NC}"
else
    cd $APP_DIR
    git fetch origin
    git reset --hard origin/$BRANCH
    echo -e "${GREEN}✓ Repository updated${NC}"
fi

# Step 7: Set up environment file
echo -e "${YELLOW}Step 7: Setting up environment...${NC}"
if [ ! -f "$APP_DIR/.env.production" ]; then
    echo -e "${YELLOW}⚠️ .env.production file not found!${NC}"
    echo -e "${YELLOW}Please create .env.production with your production credentials${NC}"
    echo -e "${YELLOW}You can use .env.production.example as a template${NC}"
    exit 1
fi
echo -e "${GREEN}✓ Environment file found${NC}"

# Step 8: Create required directories
echo -e "${YELLOW}Step 8: Creating required directories...${NC}"
mkdir -p $APP_DIR/logs
mkdir -p $APP_DIR/ssl
echo -e "${GREEN}✓ Directories created${NC}"

# Step 9: Build and start Docker containers
echo -e "${YELLOW}Step 9: Building and starting Docker containers...${NC}"
cd $APP_DIR
sudo docker-compose -f docker-compose.prod.yml build
sudo docker-compose -f docker-compose.prod.yml up -d
echo -e "${GREEN}✓ Docker containers started${NC}"

# Step 10: Run database migrations
echo -e "${YELLOW}Step 10: Running database migrations...${NC}"
sudo docker-compose -f docker-compose.prod.yml exec -T api npm run db:migrate
echo -e "${GREEN}✓ Database migrations completed${NC}"

# Step 11: Health check
echo -e "${YELLOW}Step 11: Checking application health...${NC}"
sleep 5
if curl -f http://localhost:3000/health > /dev/null 2>&1; then
    echo -e "${GREEN}✓ Application is healthy${NC}"
else
    echo -e "${RED}✗ Application health check failed${NC}"
    exit 1
fi

echo -e "${GREEN}🎉 Deployment completed successfully!${NC}"
echo -e "${GREEN}Your API is running at http://ec2-instance-ip:3000${NC}"
echo -e "${YELLOW}Don't forget to:${NC}"
echo -e "1. Configure SSL certificates in $APP_DIR/ssl/"
echo -e "2. Update your domain DNS to point to this EC2 instance"
echo -e "3. Configure AWS security groups to allow ports 80, 443, and 3000"
