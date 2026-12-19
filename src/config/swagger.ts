// Swagger configuration using swagger-jsdoc
// Every route file documents its endpoints with @swagger JSDoc blocks.

import swaggerJsdoc from 'swagger-jsdoc';

const BASE_URL = process.env.BASE_URL || 'http://localhost:6001/api/v1';
const APP_NAME = process.env.APP_NAME || 'App';

const swaggerOptions: swaggerJsdoc.Options = {
  definition: {
    openapi: '3.0.0',
    info: {
      title: `${APP_NAME} API`,
      version: process.env.APP_VERSION || '1.0.0',
      description: `API documentation for ${APP_NAME}`,
    },
    servers: [
      {
        url: BASE_URL,
        description: 'API Server',
      },
    ],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
        },
      },
    },
  },
  apis: ['./src/routes/v1/*.ts', './src/routes/*.ts'],
};

export const swaggerSpec = swaggerJsdoc(swaggerOptions);
