#!/bin/bash

# ============================================================
# MOTNIC BACKEND — INITIAL EC2 SETUP SCRIPT
# Run this once to set up the EC2 instance from scratch
# Usage: bash scripts/setup-ec2-initial.sh
# ============================================================

set -e

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

echo -e "${BLUE}╔════════════════════════════════════════════════════════════╗${NC}"
echo -e "${BLUE}║  MOTNIC BACKEND - EC2 INITIAL SETUP                        ║${NC}"
echo -e "${BLUE}╚════════════════════════════════════════════════════════════╝${NC}"

# Update system
echo -e "${YELLOW}📦 Updating system packages...${NC}"
sudo yum update -y > /dev/null 2>&1
sudo yum upgrade -y > /dev/null 2>&1
echo -e "${GREEN}✓ System updated${NC}"

# Install essential tools
echo -e "${YELLOW}📦 Installing essential tools...${NC}"
sudo yum install -y git curl wget htop nano > /dev/null 2>&1
echo -e "${GREEN}✓ Essential tools installed${NC}"

# Install Docker
echo -e "${YELLOW}📦 Installing Docker...${NC}"
sudo yum install docker -y > /dev/null 2>&1
sudo systemctl enable docker > /dev/null 2>&1
sudo systemctl start docker > /dev/null 2>&1
sudo usermod -aG docker ec2-user > /dev/null 2>&1
echo -e "${GREEN}✓ Docker installed and started${NC}"

# Install Docker Compose
echo -e "${YELLOW}📦 Installing Docker Compose...${NC}"
sudo curl -L "https://github.com/docker/compose/releases/latest/download/docker-compose-$(uname -s)-$(uname -m)" -o /usr/local/bin/docker-compose > /dev/null 2>&1
sudo chmod +x /usr/local/bin/docker-compose > /dev/null 2>&1
echo -e "${GREEN}✓ Docker Compose installed${NC}"

# Install Node.js
echo -e "${YELLOW}📦 Installing Node.js...${NC}"
curl -sL https://rpm.nodesource.com/setup_20.x | sudo bash - > /dev/null 2>&1
sudo yum install -y nodejs > /dev/null 2>&1
echo -e "${GREEN}✓ Node.js installed${NC}"

# Install PM2 (alternative to Docker)
echo -e "${YELLOW}📦 Installing PM2...${NC}"
sudo npm install -g pm2 > /dev/null 2>&1
pm2 startup
echo -e "${GREEN}✓ PM2 installed${NC}"

# Install Certbot for SSL
echo -e "${YELLOW}📦 Installing Certbot for SSL certificates...${NC}"
sudo yum install -y certbot > /dev/null 2>&1
echo -e "${GREEN}✓ Certbot installed${NC}"

# Create app directory
echo -e "${YELLOW}📁 Creating application directory...${NC}"
sudo mkdir -p /home/ec2-user/motnic-backend
sudo chown -R ec2-user:ec2-user /home/ec2-user/motnic-backend
echo -e "${GREEN}✓ Application directory created${NC}"

# Create systemd service file (optional)
echo -e "${YELLOW}🔧 Creating systemd service file...${NC}"
sudo tee /etc/systemd/system/motnic-api.service > /dev/null <<EOF
[Unit]
Description=Motnic Backend API
After=network.target docker.service
Wants=docker.service

[Service]
Type=simple
User=ec2-user
ExecStart=/usr/local/bin/docker-compose -f /home/ec2-user/motnic-backend/docker-compose.prod.yml up
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
EOF
echo -e "${GREEN}✓ Systemd service created${NC}"

# Configure firewall
echo -e "${YELLOW}🔐 Configuring firewall...${NC}"
sudo firewall-cmd --permanent --add-port=80/tcp > /dev/null 2>&1
sudo firewall-cmd --permanent --add-port=443/tcp > /dev/null 2>&1
sudo firewall-cmd --permanent --add-port=3000/tcp > /dev/null 2>&1
sudo firewall-cmd --reload > /dev/null 2>&1
echo -e "${GREEN}✓ Firewall configured${NC}"

# Display information
echo ""
echo -e "${BLUE}╔════════════════════════════════════════════════════════════╗${NC}"
echo -e "${BLUE}║  SETUP COMPLETE! 🎉                                         ║${NC}"
echo -e "${BLUE}╚════════════════════════════════════════════════════════════╝${NC}"
echo ""
echo -e "${YELLOW}Next steps:${NC}"
echo "1. Clone your repository:"
echo "   ${GREEN}git clone https://github.com/your-username/motnic-backend.git /home/ec2-user/motnic-backend${NC}"
echo ""
echo "2. Create .env.production file:"
echo "   ${GREEN}cp /home/ec2-user/motnic-backend/.env.production.example /home/ec2-user/motnic-backend/.env.production${NC}"
echo ""
echo "3. Edit the .env.production file with your production credentials:"
echo "   ${GREEN}nano /home/ec2-user/motnic-backend/.env.production${NC}"
echo ""
echo "4. Run the deployment script:"
echo "   ${GREEN}bash /home/ec2-user/motnic-backend/scripts/deploy-ec2.sh${NC}"
echo ""
echo -e "${YELLOW}Or use systemd service:${NC}"
echo "   ${GREEN}sudo systemctl start motnic-api${NC}"
echo "   ${GREEN}sudo systemctl enable motnic-api${NC}"
echo ""
