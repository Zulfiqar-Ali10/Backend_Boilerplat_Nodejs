import express from 'express';
import authRouter from './auth.router';
import userRouter from './user.router';
import notificationRouter from './notification.router';
import paymentRouter from './payment.router';

const v1Router = express.Router();

// Register every module router here (see docs/AI-DEVELOPMENT-GUIDE.md → Step 6)
v1Router.use('/auth', authRouter);
v1Router.use('/users', userRouter);
v1Router.use('/notifications', notificationRouter);
v1Router.use('/payments', paymentRouter);

export default v1Router;
