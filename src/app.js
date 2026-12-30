const express = require('express');
const cors = require('cors');
const helmet= require('helmet');
const env = require('./config/env');
const { notFound, errorHandler } = require('./middleware/errorHandler');

const app = express();

app.use(helmet())
app.use(cors({ origin: env.frontendUrl }));
app.use(express.json({limit:'1mb'}));

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.get('/',(req,res)=>{
    res.send("Hospital Management System API is running.");
})

const {query}=require('./config/db');
app.get('/api/db-test',async(req,res,next)=>{
    try{
        const result=await query('SELECT COUNT(*) AS tables FROM information_schema.tables WHERE table_schema=$1',['public']);
        res.json({connected:true, tables:Number(result.rows[0].tables)});
    }
        catch(err){
            next(err);
        }
})

app.use('/api/auth', require('./modules/auth/auth.routes'));
app.use('/api/departments', require('./modules/departments/departments.routes'));
app.use('/api', require('./modules'));
app.use(notFound);
app.use(errorHandler);
module.exports = app;
